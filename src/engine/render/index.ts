/**
 * Public renderer API. Framework-free: the preview and the offline exporter use
 * the same compositor, so what you see is what you get.
 *
 * Preview: own a `Compositor`, call `resize(cssWidth, cssHeight, dpr)` on layout
 * changes, then `render(project, time, frameSource, { viewport })` once per rAF.
 * Export: `renderFrame(canvas, project, time, frameSource, { width, height })`,
 * or reuse a `Compositor` on an `OffscreenCanvas` at project resolution.
 */

export * from '../captions';
export * from '../keystrokes';
export { blurLevelsFor, Compositor, type LayerFrame } from './compositor';
export {
  CURSOR_BASE_PX,
  type CursorMetrics,
  CursorPass,
  type CursorPassInput,
  type CursorPoint,
  createCursorPassInput,
  cursorRipplePoint,
  cursorSpriteMetrics,
  writeCursorPoint,
} from './cursorPass';
export {
  createCompositeFrameSource,
  createFrameSource,
  createLeasedFrameSource,
  EMPTY_FRAME_SOURCE,
  type FrameProvider,
  type LeasedFrameSource,
  type LeasedFrameSourceOptions,
} from './frameSource';
export type { CanvasLike } from './gl';
export {
  backgroundPresetIndex,
  buildScene,
  clipAlphaAt,
  clipBlackoutAt,
  crossfadeDuration,
  crossfadeWindow,
  deviceFrameIndex,
  findSceneLayer,
  fitCoverUV,
  framePadFor,
  maskKindIndex,
  paddingScale,
  SceneBuilder,
  selectCameraClip,
  type UvRect,
  writeClipPlacement,
  writeCoverUV,
  writeMaskResolution,
  writeSceneLayerPlacement,
  writeSpotlight,
} from './layout';
export * from './math';
export { sampleMatteAlpha } from './matteFrame';
export { nextRenderScale, RENDER_SCALES } from './quality';
export {
  disposeFrameRenderer,
  type RenderFrameOptions,
  renderFrame,
} from './renderFrame';
export * from './types';
