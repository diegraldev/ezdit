/**
 * Resolve a file from `public/` against the deployed base path.
 *
 * The editor is served from `/editor/`, so a literal `/icon.svg` would hit the
 * landing page instead of the editor bundle. Vite exposes the configured base as
 * `import.meta.env.BASE_URL` (and as `/` under Vitest).
 */
export function publicAsset(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`;
}
