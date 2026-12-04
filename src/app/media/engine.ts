/**
 * App-level accessor for the editor's one media engine.
 *
 * The singleton lives in `src/engine/media/session.ts` so editor modules can use it without
 * importing `src/app` (the allowed dependency direction is app → editor → engine). App code
 * should import it from here.
 */
export {
  ensureMediaAsset,
  forgetMediaAsset,
  getMediaEngine,
} from '@/engine/media/session';
