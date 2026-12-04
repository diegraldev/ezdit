import {
  AudioSample,
  AudioSampleSource,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
} from 'mediabunny';
import {
  type AudioChunk,
  audioFrameCount,
  type MixdownLoader,
  renderMixdownChunks,
} from '@/engine/audio';
import { Compositor } from '@/engine/render';
import type { Project } from '@/state/schema';
import { detectExportCapabilities } from './capabilities';
import { ExportError, isAbortError, wrapExportError } from './errors';
import { collectFrameRequests, createExportFrameSource } from './frames';
import type { ExportPlan } from './plan';
import {
  applyCodecSelection,
  capabilityOptions,
  createCropSampler,
  ensureExportExtension,
  exportFilename,
  planExport,
  resolveAudioSettings,
} from './plan';
import { createExportSink } from './sink';
import type {
  ExportCallbacks,
  ExportOptions,
  ExportProgress,
  ExportResult,
  ExportTimings,
} from './types';

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function abortIfNeeded(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
}

function encodeAudioChunk(chunk: AudioChunk): AudioSample {
  const channelCount = chunk.channels.length;
  const data = new Float32Array(chunk.frames * channelCount);
  for (let channel = 0; channel < channelCount; channel += 1) {
    const samples = chunk.channels[channel];
    if (samples) data.set(samples, channel * chunk.frames);
  }
  return new AudioSample({
    data,
    format: 'f32-planar',
    numberOfChannels: channelCount,
    sampleRate: chunk.sampleRate,
    timestamp: chunk.timestamp,
  });
}

function unsupportedMessage(notes: readonly string[]): string {
  const reason = notes[0] ?? 'This browser cannot encode video.';
  return `${reason} Use Chrome or Edge 94+ with hardware acceleration enabled.`;
}

/**
 * Deterministic offline export.
 *
 * Every output frame is rendered at `start + index / fps` (never wall-clock
 * time) through the canonical compositor, encoded with WebCodecs and streamed
 * to OPFS / a file handle. Audio is mixed in bounded chunks and interleaved by
 * timestamp. On cancel the encoder is aborted, every frame lease is released
 * and any partial scratch file is deleted.
 */
export async function exportProject(
  project: Project,
  options: ExportOptions,
  callbacks: ExportCallbacks = {},
): Promise<ExportResult> {
  const started = performance.now();
  const signal = options.signal;
  abortIfNeeded(signal);
  const warnings: string[] = [];
  const warningSet = new Set<string>();
  const warn = (message: string): void => {
    if (warningSet.has(message)) return;
    warningSet.add(message);
    warnings.push(message);
    callbacks.onWarning?.(message);
  };

  // 1. Plan + capability probe. This throws before allocating a GPU context
  //    when the browser cannot encode, so the dialog gets a readable reason.
  const basePlan = planExport(project, options);
  const capabilities = await detectExportCapabilities(capabilityOptions(basePlan, options));
  if (!capabilities.chosen) {
    throw new ExportError('unsupported', unsupportedMessage(capabilities.notes));
  }
  const selection = capabilities.chosen;
  const plan = applyCodecSelection(basePlan, selection);

  if (plan.audio && !options.media.decodeAudio) {
    throw new ExportError(
      'unsupported',
      'Audio export needs a media engine that can decode audio, or turn audio off.',
    );
  }
  if (typeof OffscreenCanvas === 'undefined') {
    throw new ExportError('unsupported', 'This browser cannot render an offline canvas.');
  }
  abortIfNeeded(signal);

  const filename = options.filename
    ? ensureExportExtension(options.filename, plan.container)
    : exportFilename(project.name, plan.container);
  const sink = await createExportSink(options.target, filename).catch((error: unknown) => {
    throw wrapExportError(
      error,
      'storage-failed',
      'Could not open a file for this export. Free up storage or choose another location.',
    );
  });

  let canvas: OffscreenCanvas;
  try {
    canvas = new OffscreenCanvas(plan.width, plan.height);
  } catch (error) {
    await sink.abort();
    throw new ExportError('unsupported', 'Could not allocate the export canvas.', {
      cause: error,
    });
  }
  let compositor: Compositor;
  try {
    compositor = new Compositor(canvas);
    compositor.resize(plan.width, plan.height, 1);
  } catch (error) {
    await sink.abort();
    throw new ExportError('unsupported', 'WebGL2 is required to render this export.', {
      cause: error,
    });
  }

  const timings: ExportTimings = {
    totalMs: 0,
    renderMs: 0,
    decodeWaitMs: 0,
    encodeWaitMs: 0,
    audioMs: 0,
    finalizeMs: 0,
  };
  const audioSettings = resolveAudioSettings(options.audio);
  const hasAudio = options.media.hasAudio
    ? (assetId: string) => {
        try {
          return options.media.hasAudio?.(assetId) ?? true;
        } catch {
          return true;
        }
      }
    : undefined;
  let audioTotalFrames = plan.audio ? audioFrameCount(plan.duration, plan.audioSampleRate) : 0;
  const quality = new Quality({ bitrate: plan.videoBitrate, bitrateMode: 'variable' });
  const frameSource = createExportFrameSource(options.media, { signal, onError: warn });

  let output: Output | null = null;
  let videoSource: CanvasSource | null = null;
  let audioSource: AudioSampleSource | null = null;
  let audioIterator: AsyncGenerator<AudioChunk> | null = null;
  let audioCursor: IteratorResult<AudioChunk> | null = null;
  let audioFrames = 0;
  let includeAudio = false;
  let codecString: string = selection.videoCodec;
  let audioCodecString: string | null = null;

  try {
    callbacks.onPhase?.('preparing');
    callbacks.onProgress?.(progressSnapshot(plan, 'preparing', 0, started, 0, 0, sink.bytes));

    // 2. Prepare audio first: the first chunk tells us whether an audio track
    //    is actually needed, and pulling it now surfaces decode errors early.
    if (plan.audio) {
      callbacks.onPhase?.('audio');
      const decodeAudio = options.media.decodeAudio;
      const loadAudio: MixdownLoader = async (assetId, start, end, decodeOptions) => {
        if (hasAudio && !hasAudio(assetId)) return null;
        if (!decodeAudio) return null;
        try {
          return await decodeAudio.call(options.media, assetId, {
            start,
            end,
            signal: decodeOptions?.signal ?? signal,
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          warn(`Could not decode audio from "${assetId}".`);
          return null;
        }
      };
      audioIterator = renderMixdownChunks(
        project,
        {
          range: { start: plan.start, end: plan.end },
          sampleRate: plan.audioSampleRate,
          channels: plan.audioChannels,
          chunkSeconds: audioSettings.chunkSeconds,
          decodeSeconds: audioSettings.decodeSeconds,
          masterVolume: audioSettings.masterVolume,
          hasAudio,
          signal,
          onWarning: warn,
        },
        loadAudio,
      );
      audioCursor = await audioIterator.next();
      includeAudio = !audioCursor.done && selection.audioCodec !== null;
      if (!includeAudio) audioTotalFrames = 0;
    }

    // 3. Muxer + encoder sources.
    const format =
      plan.container === 'mp4'
        ? new Mp4OutputFormat({ fastStart: sink.kind === 'memory' ? 'in-memory' : false })
        : new WebMOutputFormat();
    output = new Output({ format, target: sink.target });
    videoSource = new CanvasSource(canvas, {
      codec: selection.videoCodec,
      quality,
      keyFrameInterval: Math.max(0.25, options.keyFrameInterval ?? 2),
      hardwareAcceleration: selection.hardwareAcceleration,
      onEncoderConfig: (config) => {
        if (config.codec) codecString = config.codec;
      },
    });
    output.addVideoTrack(videoSource, { frameRate: plan.fps });
    if (includeAudio && selection.audioCodec) {
      audioSource = new AudioSampleSource({
        codec: selection.audioCodec,
        quality: new Quality({ bitrate: plan.audioBitrate }),
        onEncoderConfig: (config) => {
          if (config.codec) audioCodecString = config.codec;
        },
      });
      output.addAudioTrack(audioSource);
    }

    await output.start();

    const drainAudio = async (until: number): Promise<void> => {
      if (!audioSource || !audioIterator) return;
      while (audioCursor && !audioCursor.done && audioCursor.value.timestamp < until) {
        abortIfNeeded(signal);
        const chunk = audioCursor.value;
        const sample = encodeAudioChunk(chunk);
        try {
          await audioSource.add(sample);
        } finally {
          sample.close();
        }
        audioFrames += chunk.frames;
        audioCursor = await audioIterator.next();
      }
    };

    // 4. Frame loop. Each frame is decoded to completion before the compositor
    //    sees it; the next frame is warmed through the media engine's small
    //    prefetch window while the current frame encodes.
    const prefetch = Math.round(clamp(options.prefetchFrames ?? 2, 0, 4));
    const cropSampler = createCropSampler(project, plan.width, plan.height, plan.reframe);
    callbacks.onPhase?.('video');

    let lastProgress = 0;
    for (let index = 0; index < plan.frames; index += 1) {
      abortIfNeeded(signal);
      const frameTime = plan.start + index * plan.frameDuration;
      const requests = collectFrameRequests(project, frameTime);
      const decodeStarted = performance.now();
      const missing = await frameSource.prime(requests);
      timings.decodeWaitMs += performance.now() - decodeStarted;
      if (index === 0 && requests.length > 0 && missing === requests.length) {
        throw new ExportError(
          'decode-failed',
          'Could not decode the first frame. This browser may not support the source video codec.',
        );
      }

      const crop = cropSampler(frameTime);
      const scale = plan.width / crop.width;
      const viewport = {
        offsetX: -crop.x * scale,
        offsetY: -crop.y * scale,
        scale,
      };

      const renderStarted = performance.now();
      const cursor =
        typeof options.cursor === 'function' ? options.cursor(frameTime) : options.cursor;
      compositor.render(project, frameTime, frameSource.source, {
        viewport,
        ...(options.matteSource ? { matteSource: options.matteSource } : {}),
        ...(cursor ? { cursor } : {}),
      });
      timings.renderMs += performance.now() - renderStarted;

      if (prefetch > 0 && index + 1 < plan.frames && options.media.prefetch) {
        const nextTime = plan.start + (index + 1) * plan.frameDuration;
        for (const request of collectFrameRequests(project, nextTime)) {
          void options.media
            .prefetch(request.assetId, request.sourceTime, { frames: prefetch, signal })
            .catch(() => {
              if (!signal?.aborted) warn(`Could not prefetch a frame from "${request.assetId}".`);
            });
        }
      }

      const encodeStarted = performance.now();
      await videoSource.add(index * plan.frameDuration, plan.frameDuration);
      timings.encodeWaitMs += performance.now() - encodeStarted;

      const audioStarted = performance.now();
      await drainAudio((index + 1) * plan.frameDuration);
      timings.audioMs += performance.now() - audioStarted;

      const now = performance.now();
      if (index + 1 === plan.frames || now - lastProgress >= 100) {
        lastProgress = now;
        callbacks.onProgress?.(
          progressSnapshot(
            plan,
            'video',
            index + 1,
            started,
            audioFrames,
            audioTotalFrames,
            sink.bytes,
          ),
        );
      }
    }

    await drainAudio(Number.POSITIVE_INFINITY);
    abortIfNeeded(signal);
    audioSource?.close();
    videoSource.close();
    callbacks.onPhase?.('finalizing');
    const finalizeStarted = performance.now();
    await output.finalize();
    timings.finalizeMs = performance.now() - finalizeStarted;
    // `getMimeType` waits for every track's precise codec string; it must be
    // awaited only after the sources are closed, otherwise it never resolves.
    const mimeType = await output.getMimeType().catch(() => format.mimeType);
    if (signal?.aborted) {
      await sink.abort().catch(() => undefined);
      throw new DOMException('Export cancelled', 'AbortError');
    }
    const finished = await sink.finish(mimeType);
    timings.totalMs = performance.now() - started;

    const result: ExportResult = {
      blob: finished.blob,
      file: finished.file,
      filename: sink.filename,
      mimeType,
      container: plan.container,
      codec: codecString,
      videoCodec: selection.videoCodec,
      audioCodec: includeAudio ? selection.audioCodec : null,
      audioCodecString: includeAudio ? audioCodecString : null,
      width: plan.width,
      height: plan.height,
      fps: plan.fps,
      frames: plan.frames,
      durationSeconds: plan.frames * plan.frameDuration,
      bytes: finished.size,
      milliseconds: timings.totalMs,
      timings,
      warnings,
      cleanup: () => sink.cleanup(),
    };
    callbacks.onProgress?.(
      progressSnapshot(
        plan,
        'done',
        plan.frames,
        started,
        audioFrames,
        audioTotalFrames,
        finished.size,
      ),
    );
    callbacks.onPhase?.('done');
    return result;
  } catch (error) {
    if (audioIterator) {
      await audioIterator.return(undefined).catch(() => undefined);
    }
    if (output && output.state !== 'canceled' && output.state !== 'finalized') {
      await output.cancel().catch(() => undefined);
    }
    await sink.abort().catch(() => undefined);
    if (signal?.aborted || isAbortError(error)) {
      throw new DOMException('Export cancelled', 'AbortError');
    }
    throw wrapExportError(
      error,
      'encode-failed',
      'The export failed while encoding. Try a lower resolution or bitrate.',
    );
  } finally {
    frameSource.dispose();
    compositor.dispose();
  }
}

function progressSnapshot(
  plan: ExportPlan,
  phase: ExportProgress['phase'],
  frame: number,
  started: number,
  audioFrames: number,
  audioTotalFrames: number,
  encodedBytes: number,
): ExportProgress {
  const elapsedMs = Math.max(0, performance.now() - started);
  const rate = frame > 0 && elapsedMs > 0 ? frame / (elapsedMs / 1000) : 0;
  const percent = plan.frames > 0 ? Math.min(1, frame / plan.frames) : 0;
  return {
    phase,
    frame,
    frames: plan.frames,
    percent,
    elapsedMs,
    fps: rate,
    etaSeconds: rate > 0 ? Math.max(0, (plan.frames - frame) / rate) : null,
    encodedBytes,
    audioFrames,
    audioTotalFrames,
    width: plan.width,
    height: plan.height,
  };
}
