#!/usr/bin/env node
// Serves the combined production output: landing at /, editor at /editor/.
//
// `vite preview` only knows about one build root, and the editor now lives in
// dist/editor. This tiny server mirrors the Vercel routing (clean /editor/ URL,
// COOP/COEP only for the editor, no-store HTML) so `pnpm preview` and Playwright
// exercise the same shape that ships.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const args = process.argv.slice(2);

function flagValue(name, fallback) {
  const index = args.indexOf(name);
  return index === -1 ? fallback : (args[index + 1] ?? fallback);
}

const port = Number(flagValue('--port', process.env.PORT ?? 4173));
const host = flagValue('--host', '127.0.0.1');

const MIME = new Map(
  Object.entries({
    '.avif': 'image/avif',
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.mp4': 'video/mp4',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.tflite': 'application/octet-stream',
    '.wasm': 'application/wasm',
    '.webmanifest': 'application/manifest+json',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2',
  }),
);

const commonHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'display-capture=(self), camera=(self), microphone=(self)',
};

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

function headersFor(pathname) {
  const editor = pathname === '/editor' || pathname.startsWith('/editor/');
  const immutable =
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/editor/assets/') ||
    pathname.startsWith('/editor/fonts/');
  return {
    ...commonHeaders,
    ...(editor ? isolationHeaders : {}),
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-store',
  };
}

async function resolveFile(pathname) {
  const clean = decodeURIComponent(pathname.split('?')[0] ?? '/');
  const candidates = [];
  if (clean === '/editor') return { redirect: '/editor/' };
  if (clean.endsWith('/')) candidates.push(path.join(root, clean, 'index.html'));
  else candidates.push(path.join(root, clean));

  // Editor deep links (and /editor/) fall back to the editor shell.
  if (clean === '/editor/' || clean.startsWith('/editor/')) {
    candidates.push(path.join(root, 'editor/index.html'));
  }

  for (const candidate of candidates) {
    const normalized = path.normalize(candidate);
    if (!normalized.startsWith(root)) continue;
    try {
      const info = await stat(normalized);
      if (info.isFile()) return { file: normalized, size: info.size };
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
  const resolved = await resolveFile(url.pathname);

  if (resolved?.redirect) {
    response.writeHead(308, { Location: resolved.redirect }).end();
    return;
  }
  if (!resolved) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    return;
  }

  response.writeHead(200, {
    ...headersFor(url.pathname),
    'Content-Type': MIME.get(path.extname(resolved.file)) ?? 'application/octet-stream',
    'Content-Length': resolved.size,
  });

  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(resolved.file).pipe(response);
});

server.listen(port, host, () => {
  console.log(`ezdit preview: http://${host}:${port}/ and /editor/`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
