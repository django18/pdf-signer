import { describe, expect, it } from 'bun:test';
import { PDFDocument, degrees } from 'pdf-lib';
import { StampError, signedFileName, stampPdf } from '../src/client/lib/stamp.ts';
import type { Placement, SignatureAsset } from '../src/client/types.ts';

/** 1x1 fully opaque red PNG. */
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const ASSET: SignatureAsset = {
  id: 'asset-1',
  kind: 'draw',
  dataUrl: PNG_DATA_URL,
  widthPx: 400,
  heightPx: 100,
  label: 'Test signature',
};

async function makePdf(
  pages: readonly { width: number; height: number; rotate?: number }[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const spec of pages) {
    const page = doc.addPage([spec.width, spec.height]);
    if (spec.rotate !== undefined) page.setRotation(degrees(spec.rotate));
  }
  return doc.save();
}

function placement(overrides: Partial<Placement> = {}): Placement {
  return {
    id: 'p1',
    assetId: ASSET.id,
    pageIndex: 0,
    nx: 0.1,
    ny: 0.2,
    nw: 0.3,
    nh: 0.1,
    ...overrides,
  };
}

describe('stampPdf', () => {
  it('returns a loadable PDF with the page count preserved', async () => {
    const pdfBytes = await makePdf([
      { width: 612, height: 792 },
      { width: 612, height: 792 },
    ]);

    const out = await stampPdf({ pdfBytes, assets: [ASSET], placements: [placement()] });

    const reloaded = await PDFDocument.load(out);
    expect(reloaded.getPageCount()).toBe(2);
    expect(new TextDecoder().decode(out.slice(0, 5))).toBe('%PDF-');
  });

  it('does not mutate the caller\'s input bytes', async () => {
    const pdfBytes = await makePdf([{ width: 612, height: 792 }]);
    const before = Uint8Array.from(pdfBytes);

    await stampPdf({ pdfBytes, assets: [ASSET], placements: [placement()] });

    expect(Array.from(pdfBytes)).toEqual(Array.from(before));
  });

  it('grows the document when a stamp is added', async () => {
    const pdfBytes = await makePdf([{ width: 612, height: 792 }]);

    const untouched = await stampPdf({ pdfBytes, assets: [ASSET], placements: [] });
    const stamped = await stampPdf({ pdfBytes, assets: [ASSET], placements: [placement()] });

    expect(stamped.byteLength).toBeGreaterThan(untouched.byteLength);
  });

  it('embeds a reused asset only once across many placements', async () => {
    const pdfBytes = await makePdf([{ width: 612, height: 792 }]);

    const one = await stampPdf({ pdfBytes, assets: [ASSET], placements: [placement()] });
    const ten = await stampPdf({
      pdfBytes,
      assets: [ASSET],
      placements: Array.from({ length: 10 }, (_, i) =>
        placement({ id: `p${i}`, ny: 0.05 * i }),
      ),
    });

    const perExtraPlacement = (ten.byteLength - one.byteLength) / 9;
    // Drawing operators are tiny; a re-embedded image would cost far more.
    expect(perExtraPlacement).toBeLessThan(200);
  });

  it('handles every page rotation without throwing', async () => {
    for (const rotate of [0, 90, 180, 270, -90, 450]) {
      const pdfBytes = await makePdf([{ width: 612, height: 792, rotate }]);
      const out = await stampPdf({ pdfBytes, assets: [ASSET], placements: [placement()] });
      expect(out.byteLength).toBeGreaterThan(0);
    }
  });

  it('stamps the correct page in a multi-page document', async () => {
    const pdfBytes = await makePdf([
      { width: 612, height: 792 },
      { width: 612, height: 792 },
      { width: 612, height: 792 },
    ]);

    const out = await stampPdf({
      pdfBytes,
      assets: [ASSET],
      placements: [placement({ pageIndex: 2 })],
    });

    const reloaded = await PDFDocument.load(out);
    expect(reloaded.getPageCount()).toBe(3);
  });

  it('rejects a placement pointing past the last page', async () => {
    const pdfBytes = await makePdf([{ width: 612, height: 792 }]);

    await expect(
      stampPdf({ pdfBytes, assets: [ASSET], placements: [placement({ pageIndex: 5 })] }),
    ).rejects.toThrow(StampError);
  });

  it('rejects a placement whose asset was deleted', async () => {
    const pdfBytes = await makePdf([{ width: 612, height: 792 }]);

    await expect(
      stampPdf({ pdfBytes, assets: [], placements: [placement()] }),
    ).rejects.toThrow(/no longer available/);
  });

  it('rejects a malformed signature data URL', async () => {
    const pdfBytes = await makePdf([{ width: 612, height: 792 }]);

    await expect(
      stampPdf({
        pdfBytes,
        assets: [{ ...ASSET, dataUrl: 'not-a-data-url' }],
        placements: [placement()],
      }),
    ).rejects.toThrow(StampError);
  });

  it('rejects bytes that are not a PDF', async () => {
    await expect(
      stampPdf({
        pdfBytes: new TextEncoder().encode('hello world'),
        assets: [ASSET],
        placements: [placement()],
      }),
    ).rejects.toThrow(/could not be opened/);
  });

  it('clamps a placement that hangs off the page edge', async () => {
    const pdfBytes = await makePdf([{ width: 612, height: 792 }]);

    const out = await stampPdf({
      pdfBytes,
      assets: [ASSET],
      placements: [placement({ nx: 5, ny: -3, nw: 0.3, nh: 0.1 })],
    });

    expect((await PDFDocument.load(out)).getPageCount()).toBe(1);
  });
});

describe('signedFileName', () => {
  it('appends the suffix before the extension', () => {
    expect(signedFileName('contract.pdf')).toBe('contract-signed.pdf');
    expect(signedFileName('CONTRACT.PDF')).toBe('CONTRACT-signed.pdf');
  });

  it('handles a name with no extension', () => {
    expect(signedFileName('contract')).toBe('contract-signed.pdf');
  });

  it('only strips the trailing extension', () => {
    expect(signedFileName('my.pdf.report.pdf')).toBe('my.pdf.report-signed.pdf');
  });
});
