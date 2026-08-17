import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { normalizeRotation } from './coords.ts';
import { PDF_MAGIC, PdfFileSchema, type LoadedPdf, type PageGeometry } from '../types.ts';

/** Script tag that the standalone single-file build stuffs the worker into. */
const INLINE_WORKER_ID = 'pdf-worker-source';

let workerConfigured = false;

/**
 * Point pdf.js at its worker.
 *
 * Two shapes are supported, and neither ever touches a CDN:
 *  - served build: the worker is a sibling file under public/
 *  - standalone build: the worker source is inlined into the HTML, so it is
 *    turned into a Blob and handed over as a real Worker instance
 *
 * If the browser refuses to start a worker at all — Chrome blocks them on
 * some `file://` configurations — pdf.js falls back to running on the main
 * thread. Slower on large documents, but it still works.
 */
function configureWorker(): void {
  if (workerConfigured) return;
  workerConfigured = true;

  const inline = document.getElementById(INLINE_WORKER_ID)?.textContent;
  if (!inline) {
    // Resolved against the document, so the app works under any sub-path
    // (a project GitHub Pages site is served from /<repo>/, not from /).
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', document.baseURI).href;
    return;
  }

  try {
    const url = URL.createObjectURL(new Blob([inline], { type: 'text/javascript' }));
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(url);
  } catch (error) {
    console.warn('Worker unavailable; rendering on the main thread instead.', error);
  }
}

export class PdfLoadError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'PdfLoadError';
  }
}

/**
 * Read a picked file into a validated `LoadedPdf`.
 *
 * pdf.js takes ownership of (and detaches) whatever ArrayBuffer it is handed,
 * so we deliberately keep a separate pristine copy for pdf-lib to stamp later.
 */
export async function loadPdfFile(file: File): Promise<{ pdf: LoadedPdf; doc: PDFDocumentProxy }> {
  const parsed = PdfFileSchema.safeParse({ name: file.name, size: file.size, type: file.type });
  if (!parsed.success) {
    throw new PdfLoadError(parsed.error.issues[0]?.message ?? 'That file cannot be used.');
  }

  return loadPdfBytes(new Uint8Array(await file.arrayBuffer()), file.name);
}

/**
 * Load PDF bytes that are already in hand — a picked file, or the result of an
 * in-place edit such as find and replace.
 */
export async function loadPdfBytes(
  bytes: Uint8Array,
  fileName: string,
): Promise<{ pdf: LoadedPdf; doc: PDFDocumentProxy }> {
  configureWorker();

  const header = new TextDecoder().decode(bytes.slice(0, PDF_MAGIC.length));
  if (header !== PDF_MAGIC) {
    throw new PdfLoadError('That file is not a PDF.');
  }

  let doc: PDFDocumentProxy;
  try {
    doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  } catch (error) {
    throw new PdfLoadError(
      'This PDF could not be opened. It may be corrupt or password protected.',
      error,
    );
  }

  const pages: PageGeometry[] = [];
  for (let i = 0; i < doc.numPages; i += 1) {
    const page = await doc.getPage(i + 1);
    const unrotated = page.getViewport({ scale: 1, rotation: 0 });
    const view = page.getViewport({ scale: 1 });
    pages.push({
      pageIndex: i,
      widthPt: unrotated.width,
      heightPt: unrotated.height,
      rotation: normalizeRotation(page.rotate),
      viewWidthPt: view.width,
      viewHeightPt: view.height,
    });
  }

  return { pdf: { fileName, bytes, pages }, doc };
}

export interface RenderOptions {
  readonly doc: PDFDocumentProxy;
  readonly pageIndex: number;
  readonly canvas: HTMLCanvasElement;
  /** CSS pixels per PDF point. */
  readonly scale: number;
  readonly signal?: AbortSignal;
}

/**
 * Render one page into a canvas at device resolution, then size it down with
 * CSS so the page stays crisp on high-DPI screens.
 */
export async function renderPage({
  doc,
  pageIndex,
  canvas,
  scale,
  signal,
}: RenderOptions): Promise<void> {
  const page = await doc.getPage(pageIndex + 1);
  if (signal?.aborted) return;

  const dpr = Math.min(globalThis.devicePixelRatio || 1, 3);
  const viewport = page.getViewport({ scale: scale * dpr });
  const cssViewport = page.getViewport({ scale });

  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${Math.floor(cssViewport.width)}px`;
  canvas.style.height = `${Math.floor(cssViewport.height)}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PdfLoadError('Canvas 2D rendering is unavailable in this browser.');

  const task = page.render({ canvasContext: ctx, viewport });
  signal?.addEventListener('abort', () => task.cancel(), { once: true });

  try {
    await task.promise;
  } catch (error) {
    // A cancelled render is expected whenever the user zooms mid-paint.
    if ((error as { name?: string }).name !== 'RenderingCancelledException') throw error;
  }
}
