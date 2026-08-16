/**
 * Generates a test PDF with pages at several /Rotate values, so placement can
 * be checked against the cases that actually break naive coordinate math.
 *
 * Usage: bun tools/make-fixture.ts [out.pdf]
 */
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

const out = process.argv[2] ?? 'fixtures/sample-contract.pdf';

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);

const pages = [
  { title: 'Page 1 - normal (0deg)', rotate: 0 },
  { title: 'Page 2 - rotated 90deg', rotate: 90 },
  { title: 'Page 3 - rotated 180deg', rotate: 180 },
  { title: 'Page 4 - rotated 270deg', rotate: 270 },
];

for (const spec of pages) {
  const page = doc.addPage([612, 792]);
  page.setRotation(degrees(spec.rotate));
  page.drawText(spec.title, { x: 50, y: 720, size: 22, font, color: rgb(0.1, 0.1, 0.1) });
  page.drawText('Signed by: ______________________', { x: 50, y: 200, size: 14, font });
  page.drawText('Date: ______________', { x: 50, y: 160, size: 14, font });
  page.drawRectangle({
    x: 40,
    y: 140,
    width: 532,
    height: 100,
    borderWidth: 1,
    borderColor: rgb(0.7, 0.7, 0.7),
  });
}

await Bun.write(out, await doc.save());
console.log(`wrote ${out}`);
