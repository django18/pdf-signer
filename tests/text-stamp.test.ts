import { describe, expect, it } from 'bun:test';
import { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream, degrees } from 'pdf-lib';
import { stampPdf } from '../src/client/lib/stamp.ts';
import { hexToRgb, measureText, textAspect, textFont } from '../src/client/lib/text-metrics.ts';
import type { Placement, TextAsset } from '../src/client/types.ts';

const LETTER = { width: 612, height: 792 };

async function makePdf(rotate = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([LETTER.width, LETTER.height]);
  page.setRotation(degrees(rotate));
  return doc.save();
}

async function textAsset(text = '17/08/2026'): Promise<TextAsset> {
  const metrics = await measureText(text, 'helvetica');
  return {
    id: 'txt-1',
    kind: 'date',
    label: text,
    text,
    font: 'helvetica',
    color: '#111111',
    descentPerSize: metrics.descentPerSize,
    heightPerSize: metrics.heightPerSize,
    dataUrl: 'data:image/png;base64,unused-for-text',
    widthPx: 160 * textAspect(metrics),
    heightPx: 160,
  };
}

function placement(overrides: Partial<Placement> = {}): Placement {
  return { id: 'p1', assetId: 'txt-1', pageIndex: 0, nx: 0.1, ny: 0.5, nw: 0.2, nh: 0.02, ...overrides };
}

/** Inflate and concatenate a page's content streams. */
function pageContent(doc: PDFDocument, index: number): string {
  const page = doc.getPages()[index]!;
  const context = page.doc.context;
  const resolved = context.lookup(page.node.Contents()!);
  const streams = resolved instanceof PDFArray
    ? resolved.asArray().map((ref) => context.lookup(ref))
    : [resolved];

  return streams
    .map((stream) =>
      stream instanceof PDFRawStream
        ? new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode())
        : '',
    )
    .join('\n');
}

describe('measureText', () => {
  it('reports metrics that scale linearly with font size', async () => {
    const metrics = await measureText('17/08/2026', 'helvetica');
    expect(metrics.widthPerSize).toBeGreaterThan(0);
    expect(metrics.heightPerSize).toBeGreaterThan(0);
    expect(metrics.descentPerSize).toBeGreaterThan(0);
    // Descent is only part of the total height.
    expect(metrics.descentPerSize).toBeLessThan(metrics.heightPerSize);
  });

  it('gives wider metrics for longer strings', async () => {
    const short = await measureText('1', 'helvetica');
    const long = await measureText('17 August 2026', 'helvetica');
    expect(long.widthPerSize).toBeGreaterThan(short.widthPerSize);
    // Height depends on the font, not the string.
    expect(long.heightPerSize).toBeCloseTo(short.heightPerSize, 10);
  });

  it('distinguishes proportional from monospace fonts', async () => {
    const sans = await measureText('iiii', 'helvetica');
    const mono = await measureText('iiii', 'courier');
    expect(sans.widthPerSize).not.toBeCloseTo(mono.widthPerSize, 3);
  });

  it('caches embedded fonts across calls', async () => {
    const first = await measureText('same', 'times');
    const second = await measureText('same', 'times');
    expect(second).toEqual(first);
  });
});

describe('textFont', () => {
  it('resolves every declared key', () => {
    for (const key of ['helvetica', 'helvetica-bold', 'times', 'times-bold', 'courier'] as const) {
      expect(textFont(key).standard).toBeDefined();
    }
  });

  it('throws on an unknown key', () => {
    // @ts-expect-error deliberately invalid
    expect(() => textFont('comic-sans')).toThrow(/Unknown text font/);
  });
});

describe('hexToRgb', () => {
  it('converts hex to 0..1 components', () => {
    expect(hexToRgb('#000000')).toEqual({ r: 0, g: 0, b: 0 });
    expect(hexToRgb('#ffffff')).toEqual({ r: 1, g: 1, b: 1 });
    const blue = hexToRgb('#1d4ed8');
    expect(blue.r).toBeCloseTo(0x1d / 255, 6);
    expect(blue.g).toBeCloseTo(0x4e / 255, 6);
    expect(blue.b).toBeCloseTo(0xd8 / 255, 6);
  });

  it('tolerates a missing hash and surrounding space', () => {
    expect(hexToRgb(' 1d4ed8 ')).toEqual(hexToRgb('#1d4ed8'));
  });

  it('falls back to black on malformed input', () => {
    expect(hexToRgb('nope')).toEqual({ r: 0, g: 0, b: 0 });
    expect(hexToRgb('#fff')).toEqual({ r: 0, g: 0, b: 0 });
  });
});

describe('stampPdf with text assets', () => {
  it('writes real text operators, not an image', async () => {
    const asset = await textAsset();
    const out = await stampPdf({
      pdfBytes: await makePdf(),
      assets: [asset],
      placements: [placement()],
    });

    const content = pageContent(await PDFDocument.load(out), 0);
    expect(content).toContain('Tj');
    expect(content).not.toContain('Do');
  });

  it('embeds the literal date string', async () => {
    const asset = await textAsset('17 August 2026');
    const out = await stampPdf({
      pdfBytes: await makePdf(),
      assets: [asset],
      placements: [placement()],
    });

    const content = pageContent(await PDFDocument.load(out), 0);
    // pdf-lib writes standard-font strings as hex.
    const hex = [...'17 August 2026'].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    expect(content.toLowerCase()).toContain(hex);
  });

  it('stays far smaller than a rasterised equivalent', async () => {
    const asset = await textAsset();
    const empty = await stampPdf({ pdfBytes: await makePdf(), assets: [asset], placements: [] });
    const stamped = await stampPdf({
      pdfBytes: await makePdf(),
      assets: [asset],
      placements: [placement()],
    });

    // Font + operators; a 160px-tall PNG would cost far more than this.
    expect(stamped.byteLength - empty.byteLength).toBeLessThan(20_000);
  });

  it('scales the font size with the placement height', async () => {
    const asset = await textAsset();

    const sizeFor = async (nh: number): Promise<number> => {
      const out = await stampPdf({
        pdfBytes: await makePdf(),
        assets: [asset],
        placements: [placement({ nh })],
      });
      const content = pageContent(await PDFDocument.load(out), 0);
      const match = /\/[A-Za-z0-9-]+\s+([\d.]+)\s+Tf/.exec(content);
      return Number(match![1]);
    };

    const small = await sizeFor(0.02);
    const large = await sizeFor(0.04);
    expect(large / small).toBeCloseTo(2, 3);

    // Box height in points divided by the font's per-unit height.
    const expected = (0.02 * LETTER.height) / asset.heightPerSize;
    expect(small).toBeCloseTo(expected, 3);
  });

  it('handles every page rotation', async () => {
    const asset = await textAsset();
    for (const rotate of [0, 90, 180, 270]) {
      const out = await stampPdf({
        pdfBytes: await makePdf(rotate),
        assets: [asset],
        placements: [placement()],
      });
      expect(pageContent(await PDFDocument.load(out), 0)).toContain('Tj');
    }
  });

  it('mixes text and image placements in one pass', async () => {
    const asset = await textAsset();
    const png: import('../src/client/types.ts').BitmapAsset = {
      id: 'img-1',
      kind: 'draw',
      label: 'sig',
      dataUrl:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      widthPx: 400,
      heightPx: 100,
    };

    const out = await stampPdf({
      pdfBytes: await makePdf(),
      assets: [asset, png],
      placements: [placement(), placement({ id: 'p2', assetId: 'img-1', ny: 0.7, nh: 0.05 })],
    });

    const content = pageContent(await PDFDocument.load(out), 0);
    expect(content).toContain('Tj');
    expect(content).toContain('Do');
  });

  it('reuses one embedded font across many text placements', async () => {
    const asset = await textAsset();
    const one = await stampPdf({
      pdfBytes: await makePdf(),
      assets: [asset],
      placements: [placement()],
    });
    const many = await stampPdf({
      pdfBytes: await makePdf(),
      assets: [asset],
      placements: Array.from({ length: 10 }, (_, i) => placement({ id: `p${i}`, ny: 0.05 * i })),
    });

    expect((many.byteLength - one.byteLength) / 9).toBeLessThan(200);
  });
});
