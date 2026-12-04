import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny';
import { placeAudioChunk, planAudioRange } from './audioMath';
import { MediaError, wrapMediaError } from './errors';
import type { AudioDecodeOptions, MediaAsset } from './types';

function createAudioBuffer(length: number, channels: number, sampleRate: number): AudioBuffer {
  if (typeof AudioBuffer === 'function') {
    return new AudioBuffer({ length, numberOfChannels: channels, sampleRate });
  }
  const Offline = globalThis.OfflineAudioContext;
  if (typeof Offline === 'function') {
    return new Offline(1, length, sampleRate).createBuffer(channels, length, sampleRate);
  }
  throw new MediaError('unsupported', 'This browser cannot create audio buffers.');
}

/**
 * Decode an audio track into a Web Audio `AudioBuffer` for playback or mixdown.
 *
 * The whole requested window is decoded by definition; pass `start`/`end` to
 * decode only a clip's source range instead of a 30-minute recording. Video
 * frames are never buffered this way.
 */
export async function decodeAudioBuffer(
  asset: MediaAsset,
  options: AudioDecodeOptions = {},
): Promise<AudioBuffer> {
  if (!asset.metadata.hasAudio) {
    throw new MediaError('no-audio', `"${asset.name}" has no audio track.`);
  }

  const input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new MediaError('no-audio', `"${asset.name}" has no audio track.`);
    if (!(await track.canDecode())) {
      throw new MediaError(
        'unsupported-codec',
        `This browser cannot decode the audio codec in "${asset.name}".`,
      );
    }

    const [sampleRate, channels, computedDuration] = await Promise.all([
      track.getSampleRate(),
      track.getNumberOfChannels(),
      asset.metadata.duration > 0 ? asset.metadata.duration : input.computeDuration(),
    ]);
    const plan = planAudioRange(computedDuration, sampleRate, options.start, options.end);
    const channelCount = Math.max(1, Math.min(32, channels));
    const buffer = createAudioBuffer(Math.max(1, plan.length), channelCount, sampleRate);

    if (plan.length > 0) {
      const sink = new AudioBufferSink(track);
      for await (const wrapped of sink.buffers(plan.start, plan.end)) {
        if (options.signal?.aborted) {
          throw new MediaError('cancelled', 'Audio decode was cancelled.');
        }
        const placement = placeAudioChunk(
          wrapped.timestamp,
          wrapped.buffer.length,
          sampleRate,
          plan.frameStart,
          plan.frameEnd,
        );
        if (!placement) continue;

        for (let channel = 0; channel < channelCount; channel += 1) {
          const sourceChannel = Math.min(channel, Math.max(0, wrapped.buffer.numberOfChannels - 1));
          const source = wrapped.buffer.getChannelData(sourceChannel);
          const destination = buffer.getChannelData(channel);
          destination.set(
            source.subarray(placement.sourceStart, placement.sourceEnd),
            placement.destinationStart,
          );
        }
      }
    }

    return buffer;
  } catch (error) {
    throw wrapMediaError(error, 'decode-failed', `Could not decode audio from "${asset.name}".`);
  } finally {
    input.dispose();
  }
}
