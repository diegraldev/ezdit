/**
 * Pure caption math shared by the compositor's burned-in caption pass. No DOM,
 * no WebGL, no React: preview and export rasterise exactly the same blocks.
 */
export {
  activeWordIndex,
  type CaptionBlock,
  type CaptionLayoutOptions,
  type CaptionLine,
  type CaptionMeasure,
  type CaptionToken,
  captionAt,
  captionBlockFont,
  captionFadeAlpha,
  captionsAt,
  captionsOpacityAt,
  layoutCaptionBlocks,
  layoutCaptionLines,
} from './layout';
export {
  CAPTION_FONT_STACKS,
  CAPTION_REFERENCE_WIDTH,
  captionFont,
  DEFAULT_CAPTION_STYLE,
  type ResolvedCaptionStyle,
  resolveCaptionStyle,
} from './style';
