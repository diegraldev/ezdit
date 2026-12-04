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
  /** Set when the take has no system audio; shown as a compact warning in the HUD. */
  audioWarning: string | null;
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
  svg.setAttribute('stroke-width', '1.75');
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

/*
 * Graphite & Bone HUD. A Document PiP window gets its own stylesheet, so the
 * token values are duplicated here as constants; keep them in sync with
 * src/app/styles.css. No gradients, no coloured glows, semantic states only.
 */
const STYLE = `
.ezrec {
  --ez-panel: #151513;
  --ez-raised: #1b1b18;
  --ez-line: #ffffff1c;
  --ez-line-strong: #6b6459;
  --ez-ink: #f2efe9;
  --ez-muted: #ada79d;
  --ez-faint: #827c72;
  --ez-steel: #a9bcc9;
  --ez-bone: #e9e4d8;
  --ez-danger: #c97a6b;
  --ez-danger-ink: #e0a396;
  --ez-warning: #c9a25f;
  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  border-radius: 8px;
  border: 1px solid var(--ez-line);
  background: var(--ez-panel);
  color: var(--ez-ink);
  box-shadow:
    0 20px 50px -12px rgb(0 0 0 / 0.85),
    inset 0 1px 0 rgb(255 255 255 / 0.05);
  font-family: "Geist", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 12px;
  user-select: none;
  -webkit-user-select: none;
  overflow: hidden;
  transition: opacity 240ms cubic-bezier(0.22, 1, 0.36, 1);
}
.ezrec[data-mode="overlay"] {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 80;
  width: 300px;
  height: 44px;
}
.ezrec[data-collapsed="true"] { padding: 0 8px; }
.ezrec[data-mode="overlay"][data-collapsed="true"] { width: 288px; height: 40px; }
.ezrec[data-mode="overlay"][data-compact="true"][data-collapsed="true"] {
  width: 64px;
  height: 64px;
  padding: 0;
  border-radius: 999px;
}
.ezrec[data-compact="true"][data-collapsed="true"] {
  padding: 0;
  border-radius: 999px;
  justify-content: center;
}
.ezrec[data-surface="monitor"][data-idle="true"]:not(:hover):not(:focus-within) { opacity: 0.35; }
.ezrec * { box-sizing: border-box; }

.ezrec__expanded {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
}
.ezrec[data-collapsed="true"] .ezrec__expanded { display: none; }

.ezrec__drag {
  flex: none;
  width: 10px;
  height: 16px;
  cursor: grab;
  opacity: 0.7;
  background-image: radial-gradient(circle, var(--ez-faint) 1px, transparent 1.2px);
  background-size: 4px 5px;
  background-position: center;
}
.ezrec[data-collapsed="true"] .ezrec__drag { display: none; }
.ezrec[data-has-cam="true"] .ezrec__drag { display: none; }

.ezrec__cam {
  position: relative;
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  overflow: hidden;
  background: #0a0a09;
  border: 1px solid var(--ez-line);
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
  color: var(--ez-faint);
}
.ezrec[data-cam="false"] .ezrec__camOff { display: grid; }

.ezrec__body {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  flex: 1;
}
.ezrec__meta { display: flex; align-items: center; gap: 5px; min-width: 0; }
.ezrec__dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--ez-faint);
  flex: none;
}
.ezrec[data-phase="recording"] .ezrec__dot {
  background: var(--ez-danger);
  animation: ezrec-pulse 1.7s ease-in-out infinite;
}
.ezrec[data-phase="paused"] .ezrec__dot { background: var(--ez-warning); }
.ezrec[data-phase="countdown"] .ezrec__dot { background: var(--ez-steel); animation: ezrec-pulse 1s ease-in-out infinite; }
.ezrec__status {
  font-size: 10px;
  font-weight: 600;
  line-height: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ez-muted);
  white-space: nowrap;
}
.ezrec[data-phase="recording"] .ezrec__status { color: var(--ez-danger-ink); }
.ezrec[data-phase="paused"] .ezrec__status { color: var(--ez-warning); }
.ezrec[data-phase="countdown"] .ezrec__status { color: var(--ez-muted); }
.ezrec__surface {
  display: none;
  margin-left: auto;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ez-faint);
  border: 1px solid var(--ez-line);
  border-radius: 999px;
  padding: 2px 7px;
  white-space: nowrap;
}
.ezrec__timer {
  font-family: "Geist Mono", ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
  color: var(--ez-ink);
  min-width: 36px;
  white-space: nowrap;
}
.ezrec__audioWarn {
  display: none;
  place-items: center;
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  border: 1px solid var(--ez-warning);
  color: var(--ez-warning);
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
}
.ezrec[data-audio-warning="true"] .ezrec__audioWarn { display: inline-grid; }
.ezrec[data-compact="true"] .ezrec__audioWarn { display: none; }
.ezrec[data-countdown="true"] .ezrec__timer { color: var(--ez-steel); }
.ezrec[data-phase="paused"] .ezrec__timer { color: var(--ez-warning); }
.ezrec__meter {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 3px;
  height: 2px;
  border-radius: 999px;
  background: rgb(255 255 255 / 0.07);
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
  background: var(--ez-steel);
  transition: transform 70ms linear, opacity 120ms ease;
}
.ezrec[data-mic="false"] .ezrec__meterFill { opacity: 0.25; }

.ezrec__controls { display: flex; align-items: center; gap: 0; flex: none; }
.ezrec__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ez-muted);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.ezrec__btn:hover { background: rgb(255 255 255 / 0.05); color: var(--ez-ink); }
.ezrec__btn:active { background: rgb(255 255 255 / 0.08); }
.ezrec__btn:focus-visible { outline: 2px solid var(--ez-steel); outline-offset: 2px; }
.ezrec__btn[data-off="true"] { color: var(--ez-faint); }
.ezrec__btn--collapse { width: 24px; color: var(--ez-faint); }
.ezrec__btn--stop { color: var(--ez-danger-ink); }
.ezrec__btn--stop:hover { background: rgb(201 122 107 / 0.12); color: var(--ez-danger-ink); }
.ezrec__btn--stop svg path { fill: currentColor; }
.ezrec__iconOff { display: none; }
.ezrec__btn[data-off="true"] .ezrec__iconOn { display: none; }
.ezrec__btn[data-off="true"] .ezrec__iconOff { display: block; }
.ezrec__play { display: none; }
.ezrec[data-paused="true"] .ezrec__pause { display: none; }
.ezrec[data-paused="true"] .ezrec__play { display: block; }

.ezrec__pill {
  display: none;
  align-items: center;
  gap: 6px;
  width: 100%;
}
.ezrec[data-collapsed="true"] .ezrec__pill { display: flex; }
.ezrec[data-compact="true"] .ezrec__pill { justify-content: center; gap: 4px; }
.ezrec[data-compact="true"] .ezrec__pillTimer,
.ezrec[data-compact="true"] .ezrec__pillSpacer,
.ezrec[data-compact="true"] .ezrec__pillBtn:not(.ezrec__pillStop):not(.ezrec__pillDot) {
  display: none;
}
.ezrec[data-compact="true"] .ezrec__pillDot,
.ezrec[data-compact="true"] .ezrec__pillStop { width: 28px; height: 28px; }
.ezrec__pillDot { flex: none; }
.ezrec__pillDot .ezrec__dot { width: 6px; height: 6px; }

.ezrec__pillTimer {
  font-family: "Geist Mono", ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
  color: var(--ez-ink);
  min-width: 36px;
  white-space: nowrap;
}
.ezrec__pill .ezrec__dot { margin-left: 2px; }
.ezrec__pillBtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ez-muted);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.ezrec__pillBtn:hover { background: rgb(255 255 255 / 0.05); color: var(--ez-ink); }
.ezrec__pillBtn:focus-visible { outline: 2px solid var(--ez-steel); outline-offset: 2px; }
.ezrec__pillStop { color: var(--ez-danger-ink); }
.ezrec__pillStop:hover { background: rgb(201 122 107 / 0.12); color: var(--ez-danger-ink); }
.ezrec__pillStop svg path { fill: currentColor; }
.ezrec__pill .ezrec__pillSpacer { flex: 1; }

@keyframes ezrec-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}
@media (prefers-reduced-motion: reduce) {
  .ezrec,
  .ezrec * { transition-duration: 1ms !important; }
  .ezrec__dot { animation: none !important; }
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
  element.dataset.surface = 'unknown';
  element.dataset.audioWarning = 'false';
  element.dataset.idle = 'false';
  element.setAttribute('role', 'region');
  element.setAttribute('aria-label', 'Recorder controls');

  const style = document.createElement('style');
  style.textContent = STYLE;

  const drag = document.createElement('span');
  drag.className = 'ezrec__drag';
  drag.setAttribute('aria-hidden', 'true');

  const video = document.createElement('video');
  video.className = 'ezrec__video';
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;

  const camOff = document.createElement('div');
  camOff.className = 'ezrec__camOff';
  camOff.append(icon('videoOff', 12));

  const cam = document.createElement('div');
  cam.className = 'ezrec__cam';
  cam.append(video, camOff);

  const dot = document.createElement('span');
  dot.className = 'ezrec__dot';

  const status = document.createElement('span');
  status.className = 'ezrec__status';
  status.textContent = 'Ready';
  status.setAttribute('aria-live', 'polite');

  const surface = document.createElement('span');
  surface.className = 'ezrec__surface';

  const audioWarn = document.createElement('span');
  audioWarn.className = 'ezrec__audioWarn';
  audioWarn.textContent = '!';
  audioWarn.setAttribute('role', 'img');
  audioWarn.setAttribute('aria-label', 'System audio notice');

  const meta = document.createElement('div');
  meta.className = 'ezrec__meta';
  meta.append(dot, status, audioWarn, surface);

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
  expanded.append(drag, cam, body, controls);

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
  let lastAudioWarning: string | null = null;
  let currentWebcam: MediaStream | null = null;
  let idleTimer: number | null = null;

  /*
   * Full-screen captures collapse to a dot immediately; the expanded HUD still
   * settles back to 35% opacity after two idle seconds so it never competes
   * with the take. Any pointer or keyboard activity brings it back.
   */
  const armIdle = () => {
    if (idleTimer !== null) window.clearTimeout(idleTimer);
    element.dataset.idle = 'false';
    idleTimer = window.setTimeout(() => {
      idleTimer = null;
      element.dataset.idle = 'true';
    }, 2000);
  };
  const onActivity = () => armIdle();
  element.addEventListener('pointermove', onActivity);
  element.addEventListener('pointerdown', onActivity);
  element.addEventListener('focusin', onActivity);
  armIdle();

  const statusFor = (phase: RecorderPhase): string => {
    if (phase === 'countdown') return 'Get ready';
    if (phase === 'recording') return 'REC';
    if (phase === 'paused') return 'Pause';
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
      element.dataset.surface = state.surface;
    }

    if (state.audioWarning !== lastAudioWarning) {
      lastAudioWarning = state.audioWarning;
      element.dataset.audioWarning = String(state.audioWarning !== null);
      audioWarn.title = state.audioWarning ?? '';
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
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
      element.removeEventListener('pointermove', onActivity);
      element.removeEventListener('pointerdown', onActivity);
      element.removeEventListener('focusin', onActivity);
      video.srcObject = null;
      currentWebcam = null;
      element.remove();
    },
  };

  return view;
}
