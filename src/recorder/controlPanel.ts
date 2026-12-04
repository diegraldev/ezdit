export interface ControlPanel {
  element: HTMLDivElement;
  setElapsed: (seconds: number) => void;
}

/** Small, dependency-free panel that can be moved into a Document PiP window. */
export function createControlPanel(onStop: () => void): ControlPanel {
  const element = document.createElement('div');
  element.style.cssText = [
    'display:flex',
    'align-items:center',
    'gap:12px',
    'height:100vh',
    'padding:0 16px',
    'box-sizing:border-box',
    'font-family:ui-sans-serif,system-ui,-apple-system,sans-serif',
    'background:linear-gradient(135deg,#0b1512,#070b12)',
  ].join(';');

  const dot = document.createElement('span');
  dot.style.cssText =
    'width:10px;height:10px;border-radius:999px;background:#f87171;box-shadow:0 0 12px #f87171;flex:none';

  const copy = document.createElement('div');
  copy.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0';

  const title = document.createElement('strong');
  title.textContent = 'Recording';
  title.style.cssText = 'font-size:12px;font-weight:600;color:#e4e4e7;letter-spacing:0.01em';

  const timer = document.createElement('span');
  timer.textContent = '00:00';
  timer.style.cssText =
    'font-family:ui-monospace,monospace;font-size:11px;color:#a1a1aa;font-variant-numeric:tabular-nums';

  copy.append(title, timer);

  const stop = document.createElement('button');
  stop.type = 'button';
  stop.textContent = 'Stop';
  stop.style.cssText = [
    'margin-left:auto',
    'height:30px',
    'padding:0 12px',
    'border-radius:8px',
    'border:1px solid rgba(248,113,113,0.35)',
    'background:rgba(248,113,113,0.15)',
    'color:#fca5a5',
    'font-size:11px',
    'font-weight:600',
    'cursor:pointer',
  ].join(';');
  stop.addEventListener('click', onStop);

  element.append(dot, copy, stop);

  return {
    element,
    setElapsed: (seconds) => {
      const total = Math.max(0, Math.floor(seconds));
      timer.textContent = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(
        total % 60,
      ).padStart(2, '0')}`;
    },
  };
}
