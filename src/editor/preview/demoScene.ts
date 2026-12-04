/** Procedural stand-ins for real captured media, so the shell renders on day one. */
import type { LayerFrame } from '@/engine/render/compositor';
import type { FrameSource } from '@/engine/render/types';
import type { Clip, Project } from '@/state/schema';

function canvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  const context = element.getContext('2d');
  if (!context) throw new Error('Canvas 2D is unavailable');
  return [element, context];
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function createScreenTexture(): HTMLCanvasElement {
  const width = 1600;
  const height = 900;
  const [element, ctx] = canvas(width, height);

  const background = ctx.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, '#141412');
  background.addColorStop(1, '#080807');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  // Window chrome
  ctx.fillStyle = '#0c0c0b';
  ctx.fillRect(0, 0, width, 56);
  ctx.fillStyle = '#262521';
  ctx.fillRect(0, 55, width, 1);
  const lights = ['#6b6459', '#827c72', '#ada79d'];
  lights.forEach((color, index) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(36 + index * 26, 28, 7, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.fillStyle = '#827c72';
  ctx.font = '500 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('ezdit — src/editor/timeline/Timeline.tsx', 140, 34);

  // Activity rail
  ctx.fillStyle = '#0a0a09';
  ctx.fillRect(0, 56, 64, height);
  for (let index = 0; index < 6; index += 1) {
    ctx.fillStyle = index === 0 ? '#a9bcc9' : '#262521';
    roundedRect(ctx, 20, 90 + index * 54, 24, 24, 7);
    ctx.fill();
  }

  // Sidebar
  ctx.fillStyle = '#0c0c0b';
  ctx.fillRect(64, 56, 250, height);
  ctx.fillStyle = '#827c72';
  ctx.font = '600 13px ui-sans-serif, system-ui, sans-serif';
  ctx.fillText('EXPLORER', 88, 96);
  const files = [
    ['src', 0],
    ['app', 1],
    ['App.tsx', 2],
    ['editor', 1],
    ['preview', 2],
    ['PreviewCanvas.tsx', 3],
    ['timeline', 2],
    ['engine', 1],
    ['render', 2],
    ['compositor.ts', 3],
    ['export', 2],
  ] as const;
  files.forEach(([name, depth], index) => {
    if (depth < 3 || index % 2 === 0) {
      ctx.fillStyle = depth >= 3 ? '#ada79d' : '#d3d0c8';
      ctx.font = `${depth >= 3 ? '400' : '500'} 14px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillText(`${'  '.repeat(depth)}${name}`, 88, 132 + index * 28);
    }
  });

  // Code
  const lines: Array<[string, string][]> = [
    [
      ['import', 'keyword'],
      [' { Compositor } ', 'plain'],
      ['from', 'keyword'],
      [" '@/engine/render';", 'string'],
    ],
    [['', 'plain']],
    [
      ['export function', 'keyword'],
      [' Preview', 'fn'],
      ['() {', 'plain'],
    ],
    [
      ['  const', 'keyword'],
      [' canvas = ', 'plain'],
      ['useRef', 'fn'],
      ['<HTMLCanvasElement>(', 'plain'],
      ['null', 'const'],
      [');', 'plain'],
    ],
    [
      ['  const', 'keyword'],
      [' scene = ', 'plain'],
      ['useMemo', 'fn'],
      ['(', 'plain'],
      ['buildScene', 'fn'],
      [', []);', 'plain'],
    ],
    [['', 'plain']],
    [
      ['  useEffect', 'keyword'],
      ['(() => {', 'plain'],
    ],
    [
      ['    const', 'keyword'],
      [' compositor = ', 'plain'],
      ['new', 'keyword'],
      [' Compositor', 'fn'],
      ['(canvas.current!);', 'plain'],
    ],
    [
      ['    let', 'keyword'],
      [' raf = ', 'plain'],
      ['0', 'const'],
      [';', 'plain'],
    ],
    [
      ['    const', 'keyword'],
      [' frame = ', 'plain'],
      ['(now: number) => {', 'plain'],
    ],
    [['      compositor.render(scene, now / 1000);', 'plain']],
    [['      raf = requestAnimationFrame(frame);', 'plain']],
    [['    };', 'plain']],
    [['    frame(0);', 'plain']],
    [
      ['    return', 'keyword'],
      [' () => {', 'plain'],
    ],
    [['      cancelAnimationFrame(raf);', 'plain']],
    [['      compositor.dispose();', 'plain']],
    [['    };', 'plain']],
    [['  }, [scene]);', 'plain']],
    [['', 'plain']],
    [
      ['  return', 'keyword'],
      [' <canvas ref={canvas} className="size-full" />;', 'plain'],
    ],
    [['}', 'plain']],
  ];
  const colors: Record<string, string> = {
    keyword: '#c4d4de',
    string: '#ada79d',
    fn: '#a9bcc9',
    const: '#c9a25f',
    plain: '#d3d0c8',
  };
  ctx.font = '16px ui-monospace, SFMono-Regular, Menlo, monospace';
  lines.forEach((tokens, lineIndex) => {
    let x = 344;
    const y = 120 + lineIndex * 30;
    ctx.fillStyle = '#5a544b';
    ctx.font = '14px ui-monospace, monospace';
    ctx.fillText(String(lineIndex + 1), 318, y + 1);
    ctx.font = '16px ui-monospace, SFMono-Regular, Menlo, monospace';
    for (const [text, tone] of tokens) {
      ctx.fillStyle = colors[tone] ?? '#d3d0c8';
      ctx.fillText(text, x, y);
      x += ctx.measureText(text).width;
    }
  });

  // Terminal
  const terminalTop = 690;
  ctx.fillStyle = '#090908';
  ctx.fillRect(314, terminalTop, width - 314, height - terminalTop);
  ctx.fillStyle = '#262521';
  ctx.fillRect(314, terminalTop, width - 314, 1);
  ctx.fillStyle = '#a9bcc9';
  ctx.font = '15px ui-monospace, monospace';
  ctx.fillText('➜  ezdit  pnpm build', 340, terminalTop + 38);
  ctx.fillStyle = '#8fae96';
  ctx.fillText('✓ built in 1.42s', 340, terminalTop + 68);
  ctx.fillStyle = '#827c72';
  ctx.fillText('dist/index.html   0.61 kB │ gzip: 0.38 kB', 340, terminalTop + 98);

  // Brand mark
  ctx.fillStyle = '#a9bcc9';
  ctx.beginPath();
  ctx.arc(width - 60, 28, 10, 0, Math.PI * 2);
  ctx.fill();

  return element;
}

function createWebcamTexture(): HTMLCanvasElement {
  const width = 480;
  const height = 360;
  const [element, ctx] = canvas(width, height);
  const background = ctx.createRadialGradient(240, 170, 30, 240, 190, 320);
  background.addColorStop(0, '#2a2824');
  background.addColorStop(0.55, '#151513');
  background.addColorStop(1, '#080807');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  // Soft ring light
  const ring = ctx.createLinearGradient(0, 0, width, height);
  ring.addColorStop(0, 'rgba(169, 188, 201, 0.45)');
  ring.addColorStop(1, 'rgba(233, 228, 216, 0.12)');
  ctx.strokeStyle = ring;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(240, 186, 118, 0, Math.PI * 2);
  ctx.stroke();

  // Shoulders
  ctx.fillStyle = '#1b1b18';
  ctx.beginPath();
  ctx.ellipse(240, 390, 190, 150, 0, 0, Math.PI * 2);
  ctx.fill();

  // Head
  ctx.fillStyle = '#2c2a26';
  ctx.beginPath();
  ctx.ellipse(240, 168, 74, 92, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(242, 239, 233, 0.18)';
  ctx.beginPath();
  ctx.ellipse(218, 148, 22, 34, -0.25, 0, Math.PI * 2);
  ctx.fill();

  // Badge
  ctx.fillStyle = 'rgba(5, 8, 12, 0.62)';
  roundedRect(ctx, 18, 18, 92, 30, 15);
  ctx.fill();
  ctx.fillStyle = '#e9e4d8';
  ctx.font = '600 13px ui-sans-serif, system-ui, sans-serif';
  ctx.fillText('● CAM', 34, 38);

  return element;
}

function createCursorTexture(): HTMLCanvasElement {
  const [element, ctx] = canvas(40, 52);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.moveTo(6, 4);
  ctx.lineTo(32, 28);
  ctx.lineTo(19, 30);
  ctx.lineTo(26, 45);
  ctx.lineTo(19, 48);
  ctx.lineTo(12, 33);
  ctx.lineTo(4, 42);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#0b1018';
  ctx.stroke();
  return element;
}

export interface DemoTextures {
  screen: HTMLCanvasElement;
  webcam: HTMLCanvasElement;
  cursor: HTMLCanvasElement;
}

export function createDemoTextures(): DemoTextures {
  return {
    screen: createScreenTexture(),
    webcam: createWebcamTexture(),
    cursor: createCursorTexture(),
  };
}

export interface DemoFrameSource extends FrameSource {
  /** Re-read which clips are still fixture-only after the document changes. */
  update(project: Project): void;
}

export type DemoTextureKey = 'screen' | 'webcam';

/** Fixture a clip uses, or `null` once it references real media. */
export function demoTextureKeyForClip(clip: Clip): DemoTextureKey | null {
  if (clip.mediaId) return null;
  if (clip.kind === 'screen') return 'screen';
  if (clip.kind === 'webcam') return 'webcam';
  return null;
}

/** Every fixture-backed clip id in the document. */
export function demoTextureKeys(project: Project): Map<string, DemoTextureKey> {
  const keys = new Map<string, DemoTextureKey>();
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      const key = demoTextureKeyForClip(clip);
      if (key) keys.set(clip.id, key);
    }
  }
  return keys;
}

/**
 * Frame source for clips that carry no `mediaId`. Real media always asks the compositor for its
 * media id, so fixtures can never shadow a decoded file; `update` drops a fixture as soon as a
 * clip gains media (or is deleted).
 */
export function createDemoFrameSource(project: Project, textures: DemoTextures): DemoFrameSource {
  const screenIds = new Set<string>();
  const webcamIds = new Set<string>();

  const update = (next: Project): void => {
    screenIds.clear();
    webcamIds.clear();
    for (const track of next.tracks) {
      for (const clip of track.clips) {
        const key = demoTextureKeyForClip(clip);
        if (key === 'screen') screenIds.add(clip.id);
        else if (key === 'webcam') webcamIds.add(clip.id);
      }
    }
  };
  update(project);

  return {
    update,
    getFrame(assetId) {
      if (screenIds.has(assetId)) return textures.screen;
      if (webcamIds.has(assetId)) return textures.webcam;
      return null;
    },
  };
}

const CURSOR_PATH: Array<[number, number]> = [
  [660, 420],
  [940, 460],
  [1240, 610],
  [1110, 820],
  [620, 700],
  [520, 470],
];

function smoothstep(t: number): number {
  const clamped = Math.min(Math.max(t, 0), 1);
  return clamped * clamped * (3 - 2 * clamped);
}

function cursorPosition(time: number): { x: number; y: number } {
  const segments = CURSOR_PATH.length;
  const cursor = ((time % 12) / 12) * segments;
  const index = Math.floor(cursor);
  const from = CURSOR_PATH[index % segments];
  const to = CURSOR_PATH[(index + 1) % segments];
  if (!from || !to) return { x: 960, y: 540 };
  const t = smoothstep(cursor - index);
  return { x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t };
}

/** Same layer list feeds preview and export, just at different resolutions. */
export function buildDemoLayers(time: number): LayerFrame[] {
  const cursor = cursorPosition(time);
  const screenZoom = 1 + 0.012 * Math.sin(time * 0.35);
  return [
    {
      id: 'screen',
      x: 160,
      y: 90,
      width: 1600,
      height: 900,
      scale: screenZoom,
      opacity: 1,
      radius: 18,
    },
    {
      id: 'webcam',
      x: 1274,
      y: 642,
      width: 446,
      height: 334,
      scale: 1 + 0.015 * Math.sin(time * 0.8 + 1.2),
      opacity: 1,
      radius: 26,
    },
    {
      id: 'cursor',
      x: cursor.x,
      y: cursor.y,
      width: 36,
      height: 47,
      opacity: 1,
      radius: 0,
    },
  ];
}
