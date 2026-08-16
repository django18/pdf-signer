/**
 * Entry point for the copy of the pdf.js worker embedded in the standalone
 * build. Bundled as a classic script and emitted into a `<script>` tag that is
 * BOTH executed and read back as text, so a single copy covers two jobs:
 *
 *  - executed in the main thread, it publishes `globalThis.pdfjsWorker`, which
 *    is the hook pdf.js checks before it would otherwise `import()` the worker
 *    over the network. That makes main-thread rendering work fully offline.
 *  - read back as text and turned into a Blob, it is the source for a real
 *    Worker when the browser allows one.
 *
 * Running this in the main thread is safe: the worker's self-initialisation is
 * guarded by `typeof window === "undefined"`, so it only activates in a real
 * worker scope.
 */
// @ts-expect-error - pdfjs-dist ships no type declarations for its worker bundle.
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs';

(globalThis as Record<string, unknown>).pdfjsWorker = pdfjsWorker;
