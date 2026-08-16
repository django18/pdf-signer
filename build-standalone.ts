/**
 * Builds `dist/pdf-signer.html`: the whole app as ONE file with no server,
 * no install and no network access. Open it by double-clicking.
 *
 * Everything is inlined — app bundle, stylesheet, and the pdf.js worker, which
 * is re-bundled as a classic script so it can be started from a Blob URL on a
 * `file://` page where module workers are unreliable.
 */
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = import.meta.dir;
const outFile = resolve(root, 'dist/pdf-signer.html');

/** Neutralise any `</script` inside embedded code so it cannot close the tag. */
function escapeForScriptTag(source: string): string {
  return source.replace(/<\/script/gi, '<\\/script');
}

async function bundle(entrypoint: string, label: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [entrypoint],
    target: 'browser',
    // Classic script, not ESM: inline module scripts and module workers are
    // both restricted on file:// pages.
    format: 'iife',
    minify: true,
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
      // pdf.js reads `import.meta.url` to resolve sibling assets. That is a
      // syntax error in a classic script, and the standalone build resolves
      // nothing at runtime anyway — the worker is inlined and no asset is
      // ever fetched. Pin it to a base that would fail loudly if that ever
      // stopped being true.
      'import.meta.url': JSON.stringify('https://pdf-signer.invalid/'),
    },
  });

  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error(`Failed to bundle ${label}`);
  }

  const output = result.outputs[0];
  if (!output) throw new Error(`No output produced for ${label}`);
  return output.text();
}

const [app, worker, css] = await Promise.all([
  bundle(resolve(root, 'src/client/index.tsx'), 'client'),
  bundle(resolve(root, 'src/standalone/pdf-worker-global.ts'), 'pdf.js worker'),
  readFile(resolve(root, 'public/styles.css'), 'utf8'),
]);

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark light" />
    <title>PDF Signer</title>
    <link
      rel="icon"
      href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>✍️</text></svg>"
    />
    <style>
${css}
    </style>
  </head>
  <body>
    <div id="root"></div>
    <!-- Executed (publishes globalThis.pdfjsWorker) and also read back as
         text to build a Blob worker. One copy, both jobs. -->
    <script id="pdf-worker-source">
${escapeForScriptTag(worker)}
    </script>
    <script>
${escapeForScriptTag(app)}
    </script>
  </body>
</html>
`;

await mkdir(resolve(root, 'dist'), { recursive: true });
await writeFile(outFile, html, 'utf8');

const mb = (Buffer.byteLength(html) / 1024 / 1024).toFixed(2);
console.log(`built dist/pdf-signer.html — ${mb} MB, self-contained, open it directly`);
