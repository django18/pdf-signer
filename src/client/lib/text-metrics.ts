import { PDFDocument, StandardFonts } from 'pdf-lib';

/**
 * Font metrics for text stamps, taken from the SAME standard fonts that
 * pdf-lib will embed at save time. Measuring with canvas instead would drift
 * from the final PDF, so the on-screen box and the stamped text would not line
 * up. All metrics are linear in font size, so everything is measured per unit
 * size and scaled by the caller.
 */

export const TEXT_FONTS = [
  { key: 'helvetica', label: 'Sans', standard: StandardFonts.Helvetica, css: 'Helvetica, Arial, sans-serif', weight: 'normal' },
  { key: 'helvetica-bold', label: 'Sans bold', standard: StandardFonts.HelveticaBold, css: 'Helvetica, Arial, sans-serif', weight: 'bold' },
  { key: 'times', label: 'Serif', standard: StandardFonts.TimesRoman, css: '"Times New Roman", Times, serif', weight: 'normal' },
  { key: 'times-bold', label: 'Serif bold', standard: StandardFonts.TimesRomanBold, css: '"Times New Roman", Times, serif', weight: 'bold' },
  { key: 'courier', label: 'Mono', standard: StandardFonts.Courier, css: '"Courier New", Courier, monospace', weight: 'normal' },
] as const;

export type TextFontKey = (typeof TEXT_FONTS)[number]['key'];

export function textFont(key: TextFontKey) {
  const found = TEXT_FONTS.find((font) => font.key === key);
  if (!found) throw new Error(`Unknown text font: ${key}`);
  return found;
}

export interface TextMetrics {
  /** Advance width of the string at font size 1. */
  readonly widthPerSize: number;
  /** Ascender-to-descender height at font size 1. */
  readonly heightPerSize: number;
  /** Distance from the baseline down to the box bottom, at font size 1. */
  readonly descentPerSize: number;
}

/**
 * A scratch document whose only job is to expose standard-font metrics.
 * Embedding is async, so results are cached per font.
 */
let scratchDoc: Promise<PDFDocument> | null = null;
const fontCache = new Map<TextFontKey, Promise<Awaited<ReturnType<PDFDocument['embedFont']>>>>();

function embeddedFont(key: TextFontKey) {
  const cached = fontCache.get(key);
  if (cached) return cached;

  scratchDoc ??= PDFDocument.create();
  const promise = scratchDoc.then((doc) => doc.embedFont(textFont(key).standard));
  fontCache.set(key, promise);
  return promise;
}

export async function measureText(text: string, key: TextFontKey): Promise<TextMetrics> {
  const font = await embeddedFont(key);
  const heightPerSize = font.heightAtSize(1, { descender: true });
  const ascentPerSize = font.heightAtSize(1, { descender: false });

  return {
    widthPerSize: font.widthOfTextAtSize(text, 1),
    heightPerSize,
    descentPerSize: heightPerSize - ascentPerSize,
  };
}

/** Width-to-height ratio of the text's bounding box, independent of size. */
export function textAspect(metrics: TextMetrics): number {
  return metrics.widthPerSize / metrics.heightPerSize;
}

/** Parse `#rrggbb` into pdf-lib's 0..1 components. */
export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return { r: 0, g: 0, b: 0 };

  const value = Number.parseInt(match[1]!, 16);
  return {
    r: ((value >> 16) & 0xff) / 255,
    g: ((value >> 8) & 0xff) / 255,
    b: (value & 0xff) / 255,
  };
}
