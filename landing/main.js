const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// Sections settle in once. No parallax, no scroll hijacking; the page reads
// normally when JS or motion is unavailable.
const revealables = document.querySelectorAll('[data-reveal]');
if ('IntersectionObserver' in window && !reduceMotion.matches) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-in');
        observer.unobserve(entry.target);
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
  );
  for (const element of revealables) observer.observe(element);
} else {
  for (const element of revealables) element.classList.add('is-in');
}

// A small, honest timeline diagram: four tracks, click cues, one playhead.
// It pauses offscreen and renders a still frame when reduced motion is on.
const canvas = document.querySelector('[data-timeline]');
if (canvas instanceof HTMLCanvasElement) {
  const context = canvas.getContext('2d');
  if (context) {
    const DURATION = 18_000;
    let width = 0;
    let height = 0;
    let frame = 0;
    let startedAt = 0;
    let running = false;
    let visible = false;
    let currentX = 0;
    let geometry = [];

    const ink = (alpha) => `rgba(241, 239, 232, ${alpha})`;

    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);

      const lane = (height - 24) / 4;
      geometry = [
        { y: 12 + 2, h: Math.min(11, lane - 4), x1: 0.07, x2: 0.26, fill: 0.1, stroke: 0.2 },
        {
          y: 12 + lane + 2,
          h: Math.min(13, lane - 4),
          x1: 0.15,
          x2: 0.78,
          fill: 0.07,
          stroke: 0.2,
        },
        {
          y: 12 + lane * 2 + 3,
          h: Math.min(8, lane - 6),
          x1: 0.33,
          x2: 0.4,
          fill: 0.16,
          stroke: 0.36,
        },
        {
          y: 12 + lane * 2 + 3,
          h: Math.min(8, lane - 6),
          x1: 0.52,
          x2: 0.59,
          fill: 0.16,
          stroke: 0.36,
        },
        {
          y: 12 + lane * 2 + 3,
          h: Math.min(8, lane - 6),
          x1: 0.66,
          x2: 0.72,
          fill: 0.16,
          stroke: 0.36,
        },
        {
          y: 12 + lane * 3 + 2,
          h: Math.min(11, lane - 4),
          x1: 0.15,
          x2: 0.78,
          fill: 0.035,
          stroke: 0.14,
        },
      ];
    };

    const draw = () => {
      context.clearRect(0, 0, width, height);

      // Track rules.
      for (let index = 0; index < 4; index += 1) {
        const y = 12 + ((height - 24) / 4) * index + 0.5;
        context.fillStyle = ink(0.07);
        context.fillRect(0, y, width, 1);
      }

      // Clips: two picture tracks, zoom cues, one audio bed.
      for (const block of geometry) {
        const x = block.x1 * width;
        const w = (block.x2 - block.x1) * width;
        context.fillStyle = ink(block.fill);
        context.fillRect(x, block.y, w, block.h);
        context.strokeStyle = ink(block.stroke);
        context.lineWidth = 1;
        context.strokeRect(x + 0.5, block.y + 0.5, w - 1, block.h - 1);
      }

      // A quiet waveform in the audio track.
      const audioY = 12 + ((height - 24) / 4) * 3;
      const audioHeight = Math.min(8, (height - 24) / 4 - 6);
      for (let x = width * 0.16; x < width * 0.78; x += 3) {
        const phase = x * 0.047 + Math.sin(x * 0.013) * 2.2;
        const amplitude = (Math.sin(phase) * 0.5 + 0.5) * (audioHeight - 1) + 1;
        context.fillStyle = ink(0.17);
        context.fillRect(Math.round(x) + 0.5, audioY + (audioHeight - amplitude) / 2, 1, amplitude);
      }

      // Playhead.
      const px = 8 + (currentX / DURATION) * (width - 16);
      context.fillStyle = ink(0.58);
      context.fillRect(Math.round(px) + 0.5, 4, 1, height - 8);
      context.fillRect(Math.round(px) - 2, 0, 5, 1);
    };

    const tick = (now) => {
      if (!running) return;
      currentX = (now - startedAt) % DURATION;
      draw();
      frame = window.requestAnimationFrame(tick);
    };

    const start = () => {
      if (running || reduceMotion.matches) return;
      running = true;
      startedAt = performance.now() - currentX;
      frame = window.requestAnimationFrame(tick);
    };

    const stop = () => {
      running = false;
      window.cancelAnimationFrame(frame);
    };

    const still = () => {
      currentX = DURATION * 0.38;
      draw();
    };

    measure();
    still();

    const resize = new ResizeObserver(() => {
      measure();
      if (!running) still();
    });
    resize.observe(canvas);

    if ('IntersectionObserver' in window) {
      const visibility = new IntersectionObserver(
        (entries) => {
          visible = Boolean(entries[0]?.isIntersecting);
          if (visible) start();
          else stop();
        },
        { threshold: 0.15 },
      );
      visibility.observe(canvas);
    } else {
      start();
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop();
      else if (visible) start();
    });

    reduceMotion.addEventListener('change', () => {
      if (reduceMotion.matches) {
        stop();
        still();
      } else if (visible) {
        start();
      }
    });
  }
}
