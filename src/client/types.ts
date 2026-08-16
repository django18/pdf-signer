import { z } from 'zod';
import type { NormBox, Rotation } from './lib/coords.ts';

import type { TextFontKey } from './lib/text-metrics.ts';

export type BitmapAssetKind = 'draw' | 'type' | 'upload';
export type TextAssetKind = 'date' | 'text';
export type AssetKind = BitmapAssetKind | TextAssetKind;

interface AssetBase {
  readonly id: string;
  readonly label: string;
  /**
   * PNG data URL used for the on-page preview and the sidebar thumbnail.
   * For text assets this is only a preview — the PDF gets real vector text.
   */
  readonly dataUrl: string;
  readonly widthPx: number;
  readonly heightPx: number;
}

/** A signature drawn, typed in a script face, or uploaded as an image. */
export interface BitmapAsset extends AssetBase {
  readonly kind: BitmapAssetKind;
}

/**
 * A date or free-text stamp. Stamped as selectable, searchable vector text
 * rather than a raster image, so it stays crisp at any zoom and print size.
 */
export interface TextAsset extends AssetBase {
  readonly kind: TextAssetKind;
  readonly text: string;
  readonly font: TextFontKey;
  readonly color: string;
  /** Baseline offset from the box bottom, at font size 1. */
  readonly descentPerSize: number;
  /** Ascender-to-descender height at font size 1. */
  readonly heightPerSize: number;
}

export type SignatureAsset = BitmapAsset | TextAsset;

export function isTextAsset(asset: SignatureAsset): asset is TextAsset {
  return asset.kind === 'date' || asset.kind === 'text';
}

/** One stamp positioned on one page. Geometry is resolution independent. */
export interface Placement extends NormBox {
  readonly id: string;
  readonly assetId: string;
  readonly pageIndex: number;
}

/** Page dimensions as reported by pdf.js, before any render scaling. */
export interface PageGeometry {
  readonly pageIndex: number;
  /** Unrotated MediaBox size, in PDF points. */
  readonly widthPt: number;
  readonly heightPt: number;
  readonly rotation: Rotation;
  /** Size after /Rotate is applied — the space the user drags in. */
  readonly viewWidthPt: number;
  readonly viewHeightPt: number;
}

export interface LoadedPdf {
  readonly fileName: string;
  /** Pristine copy of the upload, kept for pdf-lib (pdf.js detaches its own). */
  readonly bytes: Uint8Array;
  readonly pages: readonly PageGeometry[];
}

/** Validation for the one untrusted input this app takes: the picked file. */
export const PdfFileSchema = z.object({
  name: z.string().min(1),
  size: z
    .number()
    .positive('File is empty')
    .max(200 * 1024 * 1024, 'File is larger than the 200 MB limit'),
  type: z.string(),
});

export const ImageFileSchema = z.object({
  name: z.string().min(1),
  size: z
    .number()
    .positive('File is empty')
    .max(10 * 1024 * 1024, 'Image is larger than the 10 MB limit'),
  type: z
    .string()
    .refine((t) => t === 'image/png' || t === 'image/jpeg', 'Only PNG or JPEG images are supported'),
});

export const PDF_MAGIC = '%PDF-';
