import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

// The landing page is a static, dependency-free build that writes to dist/.
// The editor build owns dist/editor/ and runs first, so this build must not
// empty the output directory.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/',
  build: {
    outDir: fileURLToPath(new URL('../dist', import.meta.url)),
    emptyOutDir: false,
    target: 'es2022',
    assetsDir: 'assets',
  },
});
