import { formatElapsed } from './recordingState';
import type { CaptureSurface, RecorderPhase } from './types';

export type PanelAction =
  | 'stop'
  | 'toggle-pause'
  | 'toggle-mic'
  | 'toggle-cam'
  | 'collapse'
  | 'expand';

export interface PanelState {
  phase: RecorderPhase;
  elapsed: number;
  countdown: number;
  micEnabled: boolean;
  camEnabled: boolean;
  hasMic: boolean;
  hasWebcam: boolean;
  surface: CaptureSurface;
}

export interface ControlPanelView {
  element: HTMLDivElement;
  update(state: PanelState): void;
  setLevel(level: number): void;
  setWebcam(stream: MediaStream | null): void;
  setCollapsed(collapsed: boolean): void;
  /** Dot-sized mode used while capturing a full monitor. */
  setCompact(compact: boolean): void;
  destroy(): void;
}

const ICONS = {
  pause: ['M9 5.5v13', 'M15 5.5v13'],
  play: ['M8.5 5.4 18.4 12 8.5 18.6Z'],
  mic: [
    'M12 3a2.6 2.6 0 0 0-2.6 2.6v5.2a2.6 2.6 0 0 0 5.2 0V5.6A2.6 2.6 0 0 0 12 3Z',
    'M5.6 10.6v.6a6.4 6.4 0 0 0 12.8 0v-.6',
    'M12 17.6V21',
    'M9.2 21h5.6',
  ],
  micOff: [
    'M12 3a2.6 2.6 0 0 0-2.6 2.6v5.2a2.6 2.6 0 0 0 5.2 0V5.6A2.6 2.6 0 0 0 12 3Z',
    'M5.6 10.6v.6a6.4 6.4 0 0 0 12.8 0v-.6',
    'M12 17.6V21',
    'M9.2 21h5.6',
    'M4 4l16 16',
  ],
  video: [
    'M3.5 7.6A1.6 1.6 0 0 1 5.1 6h8.3a1.6 1.6 0 0 1 1.6 1.6v8.8a1.6 1.6 0 0 1-1.6 1.6H5.1a1.6 1.6 0 0 1-1.6-1.6Z',
    'M15 10.1l5.5-3v9.8l-5.5-3',
  ],
  videoOff: [
    'M3.5 7.6A1.6 1.6 0 0 1 5.1 6h8.3a1.6 1.6 0 0 1 1.6 1.6v8.8a1.6 1.6 0 0 1-1.6 1.6H5.1a1.6 1.6 0 0 1-1.6-1.6Z',
    'M15 10.1l5.5-3v9.8l-5.5-3',
    'M4 4l16 16',
  ],
  stop: [
    'M9.1 7.4h5.8a1.7 1.7 0 0 1 1.7 1.7v5.8a1.7 1.7 0 0 1-1.7 1.7H9.1a1.7 1.7 0 0 1-1.7-1.7V9.1a1.7 1.7 0 0 1 1.7-1.7Z',
  ],
  chevronDown: ['m6.5 9.5 5.5 5 5.5-5'],
  chevronUp: ['m6.5 14.5 5.5-5 5.5 5'],
} as const;

function icon(name: keyof typeof ICONS, size = 15): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of ICONS[name]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function button(label: string, className = 'ezrec__btn'): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.setAttribute('aria-label', label);
  element.title = label;
  return element;
}

function surfaceLabel(surface: CaptureSurface): string {
  if (surface === 'monitor') return 'Full screen';
  if (surface === 'window') return 'Window';
  if (surface === 'browser') return 'Tab';
  return '';
}

const STYLE = `
.ezrec {
  --ez-line: rgba(255, 255, 255, 0.09);
  --ez-muted: #8b93a1;
  --ez-text: #eceef2;
  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  padding: 14px 14px 14px 12px;
  border-radius: 18px;
  color: var(--ez-text);
  background:
    radial-gradient(120% 160% at 0% 0%, rgba(52, 211, 153, 0.07), transparent 42%),
    linear-gradient(180deg, rgba(17, 23, 30, 0.97), rgba(6, 9, 13, 0.99));
  border: 1px solid var(--ez-line);
  box-shadow:
    0 24px 60px -18px rgba(0, 0, 0, 0.85),
    0 2px 8px rgba(0, 0, 0, 0.4),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
  font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  user-select: none;
  -webkit-user-select: none;
  overflow: hidden;
}
.ezrec[data-mode="overlay"] {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 80;
  width: 352px;
  height: 124px;
  backdrop-filter: blur(18px);
}
.ezrec[data-collapsed="true"] {
  padding: 0 10px;
  border-radius: 999px;
  width: 100%;
}
.ezrec[data-mode="overlay"][data-collapsed="true"] {
  width: 238px;
  height: 52px;
}
.ezrec[data-mode="overlay"][data-compact="true"][data-collapsed="true"] {
  width: 64px;
  height: 64px;
  padding: 0;
  border-radius: 999px;
}
.ezrec[data-compact="true"][data-collapsed="true"] {
  padding: 0;
  border-radius: 999px;
}
.ezrec * { box-sizing: border-box; }
.ezrec__expanded {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  min-width: 0;
}
.ezrec[data-collapsed="true"] .ezrec__expanded { display: none; }
.ezrec__pill {
  display: none;
  align-items: center;
  gap: 8px;
  width: 100%;
}
.ezrec[data-collapsed="true"] .ezrec__pill { display: flex; }
.ezrec[data-compact="true"] .ezrec__pill { justify-content: center; gap: 2px; }
.ezrec[data-compact="true"] .ezrec__pillTimer,
.ezrec[data-compact="true"] .ezrec__pillSpacer,
.ezrec[data-compact="true"] .ezrec__pillBtn:not(.ezrec__pillStop):not(.ezrec__pillDot) {
  display: none;
}
.ezrec[data-compact="true"] .ezrec__pillDot,
.ezrec[data-compact="true"] .ezrec__pillStop { width: 24px; height: 24px; }
.ezrec__pillDot { flex: none; }
.ezrec__pillDot .ezrec__dot { width: 9px; height: 9px; }

.ezrec__cam {
  position: relative;
  flex: none;
  width: 48px;
  height: 48px;
  border-radius: 15px;
  overflow: hidden;
  background: radial-gradient(circle at 30% 15%, #1c2731, #080b0f 72%);
  border: 1px solid rgba(255, 255, 255, 0.09);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07);
}
.ezrec[data-has-cam="false"] .ezrec__cam { display: none; }
.ezrec__video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transform: scaleX(-1);
  transition: opacity 160ms ease, filter 160ms ease;
}
.ezrec[data-cam="false"] .ezrec__video { opacity: 0.16; filter: grayscale(1); }
.ezrec__camOff {
  position: absolute;
  inset: 0;
  display: none;
  place-items: center;
  color: #7c8595;
}
.ezrec[data-cam="false"] .ezrec__camOff { display: grid; }

.ezrec__body { display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1; }
.ezrec__meta { display: flex; align-items: center; gap: 6px; min-width: 0; }
.ezrec__dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #6b7280;
  flex: none;
}
.ezrec[data-phase="recording"] .ezrec__dot { background: #f87171; box-shadow: 0 0 10px rgba(248, 113, 113, 0.8); animation: ezrec-pulse 1.7s ease-in-out infinite; }
.ezrec[data-phase="paused"] .ezrec__dot { background: #fbbf24; box-shadow: 0 0 10px rgba(251, 191, 36, 0.5); }
.ezrec[data-phase="countdown"] .ezrec__dot { background: #34d399; box-shadow: 0 0 10px rgba(52, 211, 153, 0.7); animation: ezrec-pulse 1s ease-in-out infinite; }
.ezrec__status {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ez-muted);
  white-space: nowrap;
}
.ezrec[data-phase="recording"] .ezrec__status { color: #fca5a5; }
.ezrec[data-phase="paused"] .ezrec__status { color: #fcd34d; }
.ezrec__surface {
  margin-left: auto;
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #7c8595;
  border: 1px solid rgba(255, 255, 255, 0.07);
  background: rgba(255, 255, 255, 0.03);
  border-radius: 999px;
  padding: 2px 7px;
  white-space: nowrap;
}
.ezrec__surface:empty { display: none; }
.ezrec__timer {
  font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace;
  font-size: 23px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.01em;
  color: #f6f7f9;
  transition: color 150ms ease;
}
.ezrec[data-countdown="true"] .ezrec__timer { color: #6ee7b7; font-size: 27px; }
.ezrec[data-phase="paused"] .ezrec__timer { color: #fcd34d; }
.ezrec__meter {
  height: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  overflow: hidden;
  opacity: 1;
  transition: opacity 160ms ease;
}
.ezrec[data-has-mic="false"] .ezrec__meter { opacity: 0; }
.ezrec[data-countdown="true"] .ezrec__meter { opacity: 0; }
.ezrec__meterFill {
  display: block;
  height: 100%;
  width: 100%;
  transform: scaleX(0);
  transform-origin: left center;
  border-radius: inherit;
  background: linear-gradient(90deg, #34d399, #a3e635);
  transition: transform 70ms linear, opacity 120ms ease;
}
.ezrec[data-mic="false"] .ezrec__meterFill { opacity: 0.25; }

.ezrec__controls { display: flex; align-items: center; gap: 3px; flex: none; }
.ezrec__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #9aa2b0;
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease, transform 80ms ease;
}
.ezrec__btn:hover { background: rgba(255, 255, 255, 0.08); color: #f4f4f5; }
.ezrec__btn:active { transform: scale(0.94); }
.ezrec__btn:focus-visible { outline: 2px solid #34d399; outline-offset: 2px; }
.ezrec__btn[data-off="true"] { color: #6b7280; }
.ezrec__btn--collapse { width: 26px; height: 26px; color: #6b7280; }
.ezrec__btn--stop {
  width: 34px;
  height: 34px;
  margin-left: 3px;
  border-radius: 999px;
  background: #f87171;
  color: #2a0707;
  box-shadow: 0 4px 14px -2px rgba(248, 113, 113, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.35);
}
.ezrec__btn--stop:hover { background: #fca5a5; color: #2a0707; }
.ezrec__iconOff { display: none; }
.ezrec__btn[data-off="true"] .ezrec__iconOn { display: none; }
.ezrec__btn[data-off="true"] .ezrec__iconOff { display: block; }
.ezrec__play { display: none; }
.ezrec[data-paused="true"] .ezrec__pause { display: none; }
.ezrec[data-paused="true"] .ezrec__play { display: block; }

.ezrec__pillTimer {
  font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: #e4e4e7;
  min-width: 40px;
}
.ezrec__pill .ezrec__dot { margin-left: 2px; }
.ezrec__pillBtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #9aa2b0;
  cursor: pointer;
}
.ezrec__pillBtn:hover { background: rgba(255, 255, 255, 0.08); color: #fff; }
.ezrec__pillBtn:focus-visible { outline: 2px solid #34d399; outline-offset: 2px; }
.ezrec__pillStop { background: #f87171; color: #2a0707; }
.ezrec__pillStop:hover { background: #fca5a5; color: #2a0707; }
.ezrec__pill .ezrec__pillSpacer { flex: 1; }

@keyframes ezrec-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.55; transform: scale(0.82); }
}
@media (prefers-reduced-motion: reduce) {
  .ezrec__dot { animation: none !important; }
  .ezrec__meterFill { transition: none; }
}
`;

export function createControlPanel(onAction: (action: PanelAction) => void): ControlPanelView {
  const element = document.createElement('div');
  element.className = 'ezrec';
  element.dataset.ezditHud = 'true';
  element.dataset.phase = 'idle';
  element.dataset.collapsed = 'false';
  element.dataset.compact = 'false';
  element.dataset.countdown = 'false';
  element.dataset.paused = 'false';
  element.dataset.mic = 'true';
  element.dataset.cam = 'true';
  element.dataset.hasMic = 'false';
  element.dataset.hasCam = 'false';
  element.setAttribute('role', 'region');
  element.setAttribute('aria-label', 'Recorder controls');

  const style = document.createElement('style');
  style.textContent = STYLE;

  const video = document.createElement('video');
  video.className = 'ezrec__video';
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;

  const camOff = document.createElement('div');
  camOff.className = 'ezrec__camOff';
  camOff.append(icon('videoOff', 18));

  const cam = document.createElement('div');
  cam.className = 'ezrec__cam';
  cam.append(video, camOff);

  const dot = document.createElement('span');
  dot.className = 'ezrec__dot';

  const status = document.createElement('span');
  status.className = 'ezrec__status';
  status.textContent = 'Ready';

  const surface = document.createElement('span');
  surface.className = 'ezrec__surface';

  const meta = document.createElement('div');
  meta.className = 'ezrec__meta';
  meta.append(dot, status, surface);

  const timer = document.createElement('div');
  timer.className = 'ezrec__timer';
  timer.textContent = '00:00';

  const meterFill = document.createElement('span');
  meterFill.className = 'ezrec__meterFill';
  const meter = document.createElement('div');
  meter.className = 'ezrec__meter';
  meter.append(meterFill);

  const body = document.createElement('div');
  body.className = 'ezrec__body';
  body.append(meta, timer, meter);

  const micOnIcon = icon('mic');
  const micOffIcon = icon('micOff');
  micOnIcon.classList.add('ezrec__iconOn');
  micOffIcon.classList.add('ezrec__iconOff');
  const micBtn = button('Mute microphone');
  micBtn.append(micOnIcon, micOffIcon);
  micBtn.addEventListener('click', () => onAction('toggle-mic'));

  const camOnIcon = icon('video');
  const camOffIcon = icon('videoOff');
  camOnIcon.classList.add('ezrec__iconOn');
  camOffIcon.classList.add('ezrec__iconOff');
  const camBtn = button('Turn camera off');
  camBtn.append(camOnIcon, camOffIcon);
  camBtn.addEventListener('click', () => onAction('toggle-cam'));

  const pauseIcon = icon('pause');
  const playIcon = icon('play');
  pauseIcon.classList.add('ezrec__pause');
  playIcon.classList.add('ezrec__play');
  const pauseBtn = button('Pause recording');
  pauseBtn.append(pauseIcon, playIcon);
  pauseBtn.addEventListener('click', () => onAction('toggle-pause'));

  const stopIcon = icon('stop', 14);
  const stopBtn = button('Stop recording (Ctrl/⌘ + Shift + .)', 'ezrec__btn ezrec__btn--stop');
  stopBtn.append(stopIcon);
  stopBtn.addEventListener('click', () => onAction('stop'));

  const collapseBtn = button('Minimize controls', 'ezrec__btn ezrec__btn--collapse');
  collapseBtn.append(icon('chevronDown', 14));
  collapseBtn.addEventListener('click', () => onAction('collapse'));

  const controls = document.createElement('div');
  controls.className = 'ezrec__controls';
  controls.append(micBtn, camBtn, pauseBtn, stopBtn, collapseBtn);

  const expanded = document.createElement('div');
  expanded.className = 'ezrec__expanded';
  expanded.append(cam, body, controls);

  const pillDot = document.createElement('span');
  pillDot.className = 'ezrec__dot';
  const pillDotButton = button('Expand controls', 'ezrec__pillBtn ezrec__pillDot');
  pillDotButton.append(pillDot);
  pillDotButton.addEventListener('click', () => onAction('expand'));
  const pillTimer = document.createElement('span');
  pillTimer.className = 'ezrec__pillTimer';
  pillTimer.textContent = '00:00';

  const pillPauseIcon = icon('pause', 13);
  const pillPlayIcon = icon('play', 13);
  pillPauseIcon.classList.add('ezrec__pause');
  pillPlayIcon.classList.add('ezrec__play');
  const pillPause = button('Pause recording', 'ezrec__pillBtn');
  pillPause.append(pillPauseIcon, pillPlayIcon);
  pillPause.addEventListener('click', () => onAction('toggle-pause'));

  const pillStopIcon = icon('stop', 12);
  const pillStop = button('Stop recording', 'ezrec__pillBtn ezrec__pillStop');
  pillStop.append(pillStopIcon);
  pillStop.addEventListener('click', () => onAction('stop'));

  const pillExpand = button('Expand controls', 'ezrec__pillBtn');
  pillExpand.append(icon('chevronUp', 13));
  pillExpand.addEventListener('click', () => onAction('expand'));

  const spacer = document.createElement('span');
  spacer.className = 'ezrec__pillSpacer';

  const pill = document.createElement('div');
  pill.className = 'ezrec__pill';
  pill.append(pillDotButton, pillTimer, spacer, pillPause, pillStop, pillExpand);

  element.append(style, expanded, pill);

  let lastPhase: RecorderPhase | null = null;
  let lastStatus = '';
  let lastSurface = '';
  let lastTimer = '';
  let lastPaused: boolean | null = null;
  let lastMic: boolean | null = null;
  let lastCam: boolean | null = null;
  let lastHasMic: boolean | null = null;
  let lastHasCam: boolean | null = null;
  let lastCountdown: boolean | null = null;
  let currentWebcam: MediaStream | null = null;

  const statusFor = (phase: RecorderPhase): string => {
    if (phase === 'countdown') return 'Get ready';
    if (phase === 'recording') return 'Recording';
    if (phase === 'paused') return 'Paused';
    if (phase === 'stopping') return 'Saving';
    if (phase === 'stopped') return 'Saved';
    if (phase === 'cancelled') return 'Discarded';
    return 'Ready';
  };

  const update = (state: PanelState): void => {
    if (state.phase !== lastPhase) {
      lastPhase = state.phase;
      element.dataset.phase = state.phase;
      const text = statusFor(state.phase);
      if (text !== lastStatus) {
        lastStatus = text;
        status.textContent = text;
      }
    }

    const timerText = state.countdown > 0 ? String(state.countdown) : formatElapsed(state.elapsed);
    if (timerText !== lastTimer) {
      lastTimer = timerText;
      timer.textContent = timerText;
      pillTimer.textContent = timerText;
    }

    const counting = state.countdown > 0;
    if (counting !== lastCountdown) {
      lastCountdown = counting;
      element.dataset.countdown = String(counting);
    }

    const paused = state.phase === 'paused';
    if (paused !== lastPaused) {
      lastPaused = paused;
      element.dataset.paused = String(paused);
      const label = paused ? 'Resume recording' : 'Pause recording';
      pauseBtn.title = label;
      pauseBtn.setAttribute('aria-label', label);
      pillPause.title = label;
      pillPause.setAttribute('aria-label', label);
    }

    if (state.micEnabled !== lastMic) {
      lastMic = state.micEnabled;
      element.dataset.mic = String(state.micEnabled);
      micBtn.dataset.off = String(!state.micEnabled);
      const label = state.micEnabled ? 'Mute microphone' : 'Unmute microphone';
      micBtn.title = label;
      micBtn.setAttribute('aria-label', label);
      micBtn.setAttribute('aria-pressed', String(state.micEnabled));
    }

    if (state.camEnabled !== lastCam) {
      lastCam = state.camEnabled;
      element.dataset.cam = String(state.camEnabled);
      camBtn.dataset.off = String(!state.camEnabled);
      const label = state.camEnabled ? 'Turn camera off' : 'Turn camera on';
      camBtn.title = label;
      camBtn.setAttribute('aria-label', label);
      camBtn.setAttribute('aria-pressed', String(state.camEnabled));
    }

    if (state.hasMic !== lastHasMic) {
      lastHasMic = state.hasMic;
      element.dataset.hasMic = String(state.hasMic);
      micBtn.style.display = state.hasMic ? 'inline-flex' : 'none';
    }

    if (state.hasWebcam !== lastHasCam) {
      lastHasCam = state.hasWebcam;
      element.dataset.hasCam = String(state.hasWebcam);
      camBtn.style.display = state.hasWebcam ? 'inline-flex' : 'none';
    }

    const label = surfaceLabel(state.surface);
    if (label !== lastSurface) {
      lastSurface = label;
      surface.textContent = label;
    }
  };

  const view: ControlPanelView = {
    element,
    update,
    setLevel: (level) => {
      const clamped = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
      meterFill.style.transform = `scaleX(${clamped.toFixed(3)})`;
    },
    setWebcam: (stream) => {
      if (stream === currentWebcam) return;
      currentWebcam = stream;
      video.srcObject = stream;
      if (stream) void video.play().catch(() => undefined);
    },
    setCollapsed: (collapsed) => {
      element.dataset.collapsed = String(collapsed);
    },
    setCompact: (compact) => {
      element.dataset.compact = String(compact);
    },
    destroy: () => {
      video.srcObject = null;
      currentWebcam = null;
      element.remove();
    },
  };

  return view;
}
