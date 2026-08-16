/**
 * Verifies a signed PDF by decoding each page's content stream, extracting the
 * transformation matrix applied to every drawn image XObject, and reporting
 * where that image lands in VIEW space (what a reader actually sees).
 *
 * Usage: bun tools/verify-placement.ts <signed.pdf> [expected text…]
 *
 * A page's content stream contains the document's ORIGINAL text as well as any
 * stamps, and the two are indistinguishable once written. Pass the stamp
 * strings you expect to grade only those; with no strings the run is a report
 * and always exits 0.
 */
import { PDFDocument, PDFArray, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

type Rotation = 0 | 90 | 180 | 270;

const path = process.argv[2];
if (!path) {
  console.error('usage: bun tools/verify-placement.ts <signed.pdf> [expected text…]');
  process.exit(1);
}

/** Stamp strings to grade. Empty means "report everything, fail nothing". */
const expectedText = process.argv.slice(3);
const grading = expectedText.length > 0;

const doc = await PDFDocument.load(await Bun.file(path).arrayBuffer());

/** Concatenate and inflate all content streams belonging to a page. */
function pageContent(page: ReturnType<PDFDocument['getPages']>[number]): string {
  const raw = page.node.Contents();
  if (!raw) return '';

  const context = page.doc.context;
  const resolved = context.lookup(raw);
  const streams = resolved instanceof PDFArray
    ? resolved.asArray().map((ref) => context.lookup(ref))
    : [resolved];

  return streams
    .map((stream) => {
      if (!(stream instanceof PDFRawStream)) return '';
      return new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
    })
    .join('\n');
}

/** PDF point -> view point, applying the page's /Rotate the way a reader sees it. */
function toView(px: number, py: number, W: number, H: number, rotation: Rotation) {
  switch (rotation) {
    case 0: return { dx: px, dy: H - py };
    case 90: return { dx: py, dy: px };
    case 180: return { dx: W - px, dy: py };
    case 270: return { dx: H - py, dy: W - px };
  }
}

let failures = 0;
let imagesFound = 0;
let textFound = 0;

doc.getPages().forEach((page, index) => {
  const { width: W, height: H } = page.getSize();
  const rotation = (((Math.round(page.getRotation().angle / 90) * 90) % 360) + 360) % 360 as Rotation;
  const content = pageContent(page);

  // Names of image XObjects available to this page.
  const xobjects = page.node.Resources()?.lookup(PDFName.of('XObject'));
  const imageNames = new Set<string>();
  if (xobjects && 'keys' in xobjects) {
    for (const key of (xobjects as { keys(): PDFName[] }).keys()) {
      imageNames.add(key.asString().replace(/^\//, ''));
    }
  }

  // pdf-lib emits translate, rotate and scale as SEPARATE `cm` operators, so
  // every matrix inside the q/Q block must be composed before it is applied.
  // Anchor on the `Do`, then walk back to the NEAREST preceding `q`. A lazy
  // forward match would start at an earlier q and wrongly inherit that block's
  // transforms.
  const drawPattern = /\/([A-Za-z0-9_.-]+)\s+Do/g;
  const lastQPattern = /(^|[\s>\]])q(?=[\s])/g;
  const cmPattern = /([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+cm/g;

  type Matrix = { a: number; b: number; c: number; d: number; e: number; f: number };
  const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const multiply = (m: Matrix, n: Matrix): Matrix => ({
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e,
    f: m.b * n.e + m.d * n.f + m.f,
  });

  for (const draw of content.matchAll(drawPattern)) {
    const name = draw[1]!;
    if (!imageNames.has(name)) continue;

    const prefix = content.slice(0, draw.index!);
    let qIndex = -1;
    for (const q of prefix.matchAll(lastQPattern)) qIndex = q.index! + q[1]!.length;
    const body = qIndex >= 0 ? prefix.slice(qIndex) : prefix;

    let m = IDENTITY;
    for (const cm of body.matchAll(cmPattern)) {
      const [, a, b, c, d, e, f] = cm;
      m = multiply(m, { a: +a!, b: +b!, c: +c!, d: +d!, e: +e!, f: +f! });
    }

    // The image occupies the unit square; map its corners through the matrix.
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => ({
      x: m.a * u! + m.c * v! + m.e,
      y: m.b * u! + m.d * v! + m.f,
    }));

    const viewCorners = corners.map((p) => toView(p.x, p.y, W, H, rotation));
    const left = Math.min(...viewCorners.map((p) => p.dx));
    const right = Math.max(...viewCorners.map((p) => p.dx));
    const top = Math.min(...viewCorners.map((p) => p.dy));
    const bottom = Math.max(...viewCorners.map((p) => p.dy));

    const viewW = rotation === 90 || rotation === 270 ? H : W;
    const viewH = rotation === 90 || rotation === 270 ? W : H;

    // Is the image upright on screen? Local +y must map to view-up (smaller dy).
    const origin = toView(m.e, m.f, W, H, rotation);
    const up = toView(m.c + m.e, m.d + m.f, W, H, rotation);
    const right1 = toView(m.a + m.e, m.b + m.f, W, H, rotation);
    const upright =
      up.dy < origin.dy - 0.001 &&
      Math.abs(up.dx - origin.dx) < 0.001 &&
      right1.dx > origin.dx + 0.001 &&
      Math.abs(right1.dy - origin.dy) < 0.001;

    if (!upright) failures += 1;
    imagesFound += 1;

    console.log(
      `page ${index + 1} (rotate ${rotation}, view ${viewW}x${viewH}) image /${name}\n` +
        `  view box : left ${left.toFixed(2)}  top ${top.toFixed(2)}  ` +
        `w ${(right - left).toFixed(2)}  h ${(bottom - top).toFixed(2)}\n` +
        `  as %     : left ${((left / viewW) * 100).toFixed(4)}%  top ${((top / viewH) * 100).toFixed(4)}%  ` +
        `w ${(((right - left) / viewW) * 100).toFixed(4)}%  h ${(((bottom - top) / viewH) * 100).toFixed(4)}%\n` +
        `  upright  : ${upright ? 'YES' : 'NO  <-- FAIL'}`,
    );
  }

  // --- vector text stamps -------------------------------------------------
  // pdf-lib's drawText emits `BT /Font size Tf ... a b c d e f Tm <hex> Tj ET`,
  // where (e, f) is the BASELINE origin and (a, b) is the text direction.
  const textBlockPattern = /BT\s+([\s\S]*?)ET/g;
  const tfPattern = /\/([A-Za-z0-9_.-]+)\s+([\d.]+)\s+Tf/;
  const tmPattern = /([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+Tm/;
  const hexPattern = /<([0-9A-Fa-f]*)>\s*Tj/;

  for (const block of content.matchAll(textBlockPattern)) {
    const body = block[1]!;
    const tf = tfPattern.exec(body);
    const tm = tmPattern.exec(body);
    const hex = hexPattern.exec(body);
    if (!tf || !tm || !hex) continue;

    const size = Number(tf[2]);
    const a = Number(tm[1]);
    const b = Number(tm[2]);
    const e = Number(tm[5]);
    const f = Number(tm[6]);

    const decoded = (hex[1]!.match(/../g) ?? [])
      .map((byte) => String.fromCharCode(Number.parseInt(byte, 16)))
      .join('');

    const baseline = toView(e, f, W, H, rotation);
    // A point one unit along the text direction, to check reading orientation.
    const along = toView(e + a, f + b, W, H, rotation);
    const upright = along.dx > baseline.dx + 1e-9 && Math.abs(along.dy - baseline.dy) < 1e-6;

    const viewW = rotation === 90 || rotation === 270 ? H : W;
    const viewH = rotation === 90 || rotation === 270 ? W : H;

    const isTarget = grading && expectedText.includes(decoded);
    if (isTarget && !upright) failures += 1;
    if (isTarget || !grading) textFound += 1;
    if (grading && !isTarget) continue;

    console.log(
      `page ${index + 1} (rotate ${rotation}, view ${viewW}x${viewH}) text "${decoded}"\n` +
        `  font size: ${size.toFixed(4)}\n` +
        `  baseline : x ${baseline.dx.toFixed(2)}  y ${baseline.dy.toFixed(2)}\n` +
        `  as %     : x ${((baseline.dx / viewW) * 100).toFixed(4)}%  y ${((baseline.dy / viewH) * 100).toFixed(4)}%\n` +
        `  upright  : ${upright ? 'YES' : 'NO  <-- FAIL'}`,
    );
  }
});

console.log(
  `\n${imagesFound} image stamp(s), ${textFound} text run(s), ${failures} orientation failure(s)` +
    (grading ? '' : '\nreport only — pass expected stamp strings as extra arguments to grade them'),
);
process.exit(failures === 0 ? 0 : 1);
