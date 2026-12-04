type Listener = () => void;

/**
 * Transport state is deliberately outside React and outside Zustand.
 * The playhead updates at display refresh rate; React must not re-render for it.
 */
class Transport {
  time = 0;
  playing = false;
  duration = 27;
  private listeners = new Set<Listener>();
  private frame = 0;
  private lastNow = 0;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  seek(time: number): void {
    this.time = Math.min(Math.max(time, 0), this.duration);
    this.emit();
  }

  setDuration(duration: number): void {
    this.duration = Math.max(duration, 0.1);
    this.time = Math.min(this.time, this.duration);
    this.emit();
  }

  play(): void {
    if (this.playing) return;
    if (this.time >= this.duration) this.time = 0;
    this.playing = true;
    this.lastNow = performance.now();
    this.frame = requestAnimationFrame(this.tick);
    this.emit();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.frame);
    this.emit();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  private tick = (now: number): void => {
    if (!this.playing) return;
    const delta = Math.min((now - this.lastNow) / 1000, 0.1);
    this.lastNow = now;
    this.time += delta;
    if (this.time >= this.duration) {
      this.time = this.duration;
      this.pause();
    }
    this.emit();
    if (this.playing) this.frame = requestAnimationFrame(this.tick);
  };

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.listeners.clear();
  }
}

export const transport = new Transport();
