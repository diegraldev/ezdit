import { rmsOf, rmsToLevel } from './audioLevel';

/**
 * Mic level meter. Creates a tiny Web Audio graph that is never connected to the speakers, so it
 * cannot feed back. Updates arrive at ~20 Hz and are written straight to the HUD, never to React.
 */
export class MicLevelMeter {
  private readonly stream: MediaStream;
  private readonly onLevel: (level: number) => void;
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private samples: Float32Array<ArrayBuffer> | null = null;
  private timer: number | null = null;
  private stopped = false;

  constructor(stream: MediaStream, onLevel: (level: number) => void) {
    this.stream = stream;
    this.onLevel = onLevel;
  }

  async start(): Promise<void> {
    if (this.stopped) return;
    try {
      const context = new AudioContext();
      await context.resume();
      if (this.stopped) {
        void context.close().catch(() => undefined);
        return;
      }
      const source = context.createMediaStreamSource(this.stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;
      source.connect(analyser);
      this.context = context;
      this.source = source;
      this.analyser = analyser;
      this.samples = new Float32Array(analyser.fftSize);
      this.timer = window.setInterval(() => this.tick(), 50);
    } catch {
      // A missing meter must never break the recording; the panel simply stays quiet.
      this.onLevel(0);
    }
  }

  private tick(): void {
    const analyser = this.analyser;
    const samples = this.samples;
    if (!analyser || !samples) return;
    analyser.getFloatTimeDomainData(samples);
    this.onLevel(rmsToLevel(rmsOf(samples)));
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.onLevel(0);
    this.analyser?.disconnect();
    this.source?.disconnect();
    this.analyser = null;
    this.source = null;
    this.samples = null;
    const context = this.context;
    this.context = null;
    if (context) void context.close().catch(() => undefined);
  }
}
