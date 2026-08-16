import { Elysia } from 'elysia';
import { resolve, normalize, join } from 'node:path';

const PORT = Number(process.env.PORT ?? 4321);
const PUBLIC_DIR = resolve(import.meta.dir, '../../public');

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "frame-ancestors 'none'",
].join('; ');

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  // The bundle is rebuilt in place with no fingerprint, so it must revalidate.
  'cache-control': 'no-cache',
};

/**
 * Resolve a request path inside PUBLIC_DIR, rejecting anything that escapes it.
 * Returns null for traversal attempts rather than throwing.
 */
function resolvePublicPath(pathname: string): string | null {
  const decoded = decodeURIComponent(pathname);
  if (decoded.includes('\0')) return null;

  const relative = normalize(decoded).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
  const candidate = resolve(join(PUBLIC_DIR, relative));

  return candidate === PUBLIC_DIR || candidate.startsWith(`${PUBLIC_DIR}/`) ? candidate : null;
}

/**
 * Static host only. Every PDF operation happens in the browser, so this server
 * never receives, stores, or logs document contents.
 *
 * Files are read per request (not cached at boot) so `bun run dev` picks up a
 * rebuilt bundle without a restart.
 */
const app = new Elysia()
  .get('/health', () => ({ ok: true }))
  .get('/*', async ({ path, set }) => {
    const resolved = resolvePublicPath(path === '/' ? '/index.html' : path);
    if (!resolved) {
      set.status = 400;
      return 'Bad request';
    }

    let file = Bun.file(resolved);
    if (!(await file.exists())) {
      // Unknown paths fall back to the app shell.
      file = Bun.file(join(PUBLIC_DIR, 'index.html'));
      if (!(await file.exists())) {
        set.status = 404;
        return 'Not found';
      }
    }

    for (const [key, value] of Object.entries(SECURITY_HEADERS)) set.headers[key] = value;
    return file;
  })
  .listen(PORT);

console.log(`PDF Signer → http://localhost:${app.server?.port ?? PORT}`);
