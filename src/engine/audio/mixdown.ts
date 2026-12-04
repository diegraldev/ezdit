export interface MixdownClip {
  buffer: AudioBuffer;
  start: number;
  duration: number;
  sourceIn: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  muted: boolean;
}

export interface MixdownOptions {
  sampleRate?: number;
  channels?: number;
  masterVolume?: number;
}

/**
 * Sum all audio clips into one buffer with volume and fade envelopes.
 * Runs on the audio thread (OfflineAudioContext), never on the main thread.
 */
export async function renderMixdown(
  clips: MixdownClip[],
  duration: number,
  options: MixdownOptions = {},
): Promise<AudioBuffer> {
  const sampleRate = options.sampleRate ?? 48_000;
  const channels = options.channels ?? 2;
  const frames = Math.max(1, Math.ceil(duration * sampleRate));
  const context = new OfflineAudioContext(channels, frames, sampleRate);
  const master = context.createGain();
  master.gain.value = options.masterVolume ?? 1;
  master.connect(context.destination);

  for (const clip of clips) {
    if (clip.muted || clip.volume <= 0 || clip.duration <= 0) continue;

    const source = context.createBufferSource();
    source.buffer = clip.buffer;

    const gain = context.createGain();
    const start = Math.max(0, clip.start);
    const end = Math.min(duration, clip.start + clip.duration);
    if (end <= start) continue;

    const fadeIn = Math.min(clip.fadeIn, end - start);
    const fadeOut = Math.min(clip.fadeOut, end - start - fadeIn);
    const level = clip.volume;

    gain.gain.setValueAtTime(fadeIn > 0 ? 0 : level, start);
    if (fadeIn > 0) gain.gain.linearRampToValueAtTime(level, start + fadeIn);
    if (fadeOut > 0) {
      gain.gain.setValueAtTime(level, end - fadeOut);
      gain.gain.linearRampToValueAtTime(0, end);
    }

    source.connect(gain);
    gain.connect(master);
    source.start(start, Math.min(clip.sourceIn, clip.buffer.duration), end - start);
  }

  return context.startRendering();
}
