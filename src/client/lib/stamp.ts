import { PDFDocument, degrees, rgb } from 'pdf-lib';
import { clampNormBox, localToPdf, normBoxToPdf, normalizeRotation, viewportSize } from './coords.ts';
import { hexToRgb, textFont } from './text-metrics.ts';
import { isTextAsset, type Placement, type SignatureAsset } from '../types.ts';

export interface StampInput {
  /** Original PDF bytes. Not mutated. */
  readonly pdfBytes: Uint8Array;
  readonly assets: readonly SignatureAsset[];
  readonly placements: readonly Placement[];
  /**
   * Flatten AcroForm fields before stamping. Without this, a PDF with form
   * fields can render our stamp underneath its own appearance streams.
   */
  readonly flattenForms?: boolean;
}

export class StampError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'StampError';
  }
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new StampError('Signature image is not a valid data URL');
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Flattening throws on some real-world PDFs (broken widget annotations,
 * missing appearance streams). A failure here must not lose the user's work,
 * so we degrade to stamping the un-flattened document.
 */
function tryFlattenForms(doc: PDFDocument): void {
  try {
    const form = doc.getForm();
    if (form.getFields().length === 0) return;
    form.flatten();
  } catch (error) {
    console.warn('Form flattening failed; stamping the original form instead.', error);
  }
}

/**
 * Draw every placement onto a copy of the PDF and return the new bytes.
 * Each asset is embedded once and reused across all of its placements.
 */
export async function stampPdf(input: StampInput): Promise<Uint8Array> {
  const { pdfBytes, assets, placements, flattenForms = true } = input;

  let doc: PDFDocument;
  try {
    // Slice so pdf-lib never takes ownership of the caller's buffer.
    doc = await PDFDocument.load(pdfBytes.slice(), { ignoreEncryption: true });
  } catch (error) {
    throw new StampError('This PDF could not be opened. It may be corrupt or password protected.', error);
  }

  if (flattenForms) tryFlattenForms(doc);

  const pages = doc.getPages();
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  const embeddedImages = new Map<string, Awaited<ReturnType<PDFDocument['embedPng']>>>();
  const embeddedFonts = new Map<string, Awaited<ReturnType<PDFDocument['embedFont']>>>();

  for (const placement of placements) {
    const page = pages[placement.pageIndex];
    if (!page) {
      throw new StampError(`Placement refers to page ${placement.pageIndex + 1}, which does not exist.`);
    }

    const asset = assetById.get(placement.assetId);
    if (!asset) {
      throw new StampError(`Placement refers to a signature that is no longer available.`);
    }

    const { width, height } = page.getSize();
    const rotation = normalizeRotation(page.getRotation().angle);
    const box = clampNormBox(placement);
    const spec = normBoxToPdf(box, { width, height }, rotation);

    if (isTextAsset(asset)) {
      const fontKey = textFont(asset.font).standard;
      let font = embeddedFonts.get(fontKey);
      if (!font) {
        font = await doc.embedFont(fontKey);
        embeddedFonts.set(fontKey, font);
      }

      // The box height is the full ascender-to-descender extent, so the font
      // size follows from it directly.
      const viewport = viewportSize({ width, height }, rotation);
      const boxHeightPt = box.nh * viewport.height;
      const size = boxHeightPt / asset.heightPerSize;

      // drawText anchors on the BASELINE, which sits `descent` above the box
      // bottom. Transform that offset through the same rotation as the box.
      const origin = localToPdf(spec, 0, asset.descentPerSize * size);
      const { r, g, b } = hexToRgb(asset.color);

      page.drawText(asset.text, {
        x: origin.x,
        y: origin.y,
        size,
        font,
        color: rgb(r, g, b),
        rotate: degrees(spec.rotateDeg),
      });
      continue;
    }

    let image = embeddedImages.get(asset.id);
    if (!image) {
      try {
        image = await doc.embedPng(dataUrlToBytes(asset.dataUrl));
      } catch (error) {
        throw new StampError(`Signature "${asset.label}" could not be embedded.`, error);
      }
      embeddedImages.set(asset.id, image);
    }

    page.drawImage(image, {
      x: spec.x,
      y: spec.y,
      width: spec.width,
      height: spec.height,
      rotate: degrees(spec.rotateDeg),
    });
  }

  try {
    return await doc.save();
  } catch (error) {
    throw new StampError('The signed PDF could not be written.', error);
  }
}

export function signedFileName(original: string): string {
  const withoutExt = original.replace(/\.pdf$/i, '');
  return `${withoutExt}-signed.pdf`;
}

export function downloadBytes(bytes: Uint8Array, fileName: string): void {
  // Copy into a fresh ArrayBuffer so the Blob never aliases a SharedArrayBuffer.
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);

  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
