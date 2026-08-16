/**
 * Bundles the client and copies the pdf.js worker into public/.
 *
 * The worker is copied rather than loaded from a CDN so the whole app runs
 * offline and no document metadata can leak to a third party.
 */
import { mkdir, copyFile } from 'node:fs/promises';
import { watch as watchDir } from 'node:fs';
import { resolve } from 'node:path';

const root = import.meta.dir;
const outdir = resolve(root, 'public/dist');
const watch = process.argv.includes('--watch');

await mkdir(outdir, { recursive: true });

const workerSource = resolve(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs');
await copyFile(workerSource, resolve(root, 'public/pdf.worker.min.mjs'));

async function build(): Promise<boolean> {
  const result = await Bun.build({
    entrypoints: [resolve(root, 'src/client/index.tsx')],
    outdir,
    target: 'browser',
    format: 'esm',
    splitting: false,
    minify: !watch,
    sourcemap: watch ? 'linked' : 'none',
    naming: { entry: 'app.js' },
    define: { 'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production') },
  });

  if (!result.success) {
    for (const log of result.logs) console.error(log);
    return false;
  }

  const bytes = result.outputs.reduce((total, output) => total + output.size, 0);
  console.log(`built public/dist/app.js — ${(bytes / 1024).toFixed(0)} kB`);
  return true;
}

const ok = await build();
if (!watch) process.exit(ok ? 0 : 1);

// Coalesce the burst of events an editor fires for a single save.
let pending: ReturnType<typeof setTimeout> | null = null;
watchDir(resolve(root, 'src/client'), { recursive: true }, () => {
  if (pending) clearTimeout(pending);
  pending = setTimeout(() => {
    pending = null;
    void build();
  }, 60);
});

console.log('watching src/client for changes…');
