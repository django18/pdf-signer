/**
 * Coordinate conversion between three spaces:
 *
 *   1. View space   — what the user sees & drags in. Origin top-left, y grows DOWN.
 *                     Dimensions already account for the page's /Rotate entry.
 *   2. Normalised   — view space divided by view width/height. Range 0..1.
 *                     This is what we persist, so render scale/DPR never matters.
 *   3. PDF space    — pdf-lib draw space. Origin bottom-left, y grows UP,
 *                     dimensions are the UNROTATED MediaBox.
 *
 * Everything here is pure so it can be unit tested without a PDF.
 */

export type Rotation = 0 | 90 | 180 | 270;

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Axis-aligned box in view space (top-left origin). */
export interface ViewBox {
  readonly vx: number;
  readonly vy: number;
  readonly vw: number;
  readonly vh: number;
}

/** Normalised box, each component a 0..1 fraction of the view size. */
export interface NormBox {
  readonly nx: number;
  readonly ny: number;
  readonly nw: number;
  readonly nh: number;
}

/** Arguments for `PDFPage.drawImage`. */
export interface DrawSpec {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotateDeg: Rotation;
}

/** Coerce any /Rotate value (may be negative or >360) into 0|90|180|270. */
export function normalizeRotation(deg: number): Rotation {
  const snapped = Math.round(deg / 90) * 90;
  const wrapped = ((snapped % 360) + 360) % 360;
  return wrapped as Rotation;
}

/** Size of the page as displayed, after /Rotate is applied. */
export function viewportSize(unrotated: Size, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270
    ? { width: unrotated.height, height: unrotated.width }
    : { width: unrotated.width, height: unrotated.height };
}

export function toNormBox(box: ViewBox, viewport: Size): NormBox {
  return {
    nx: box.vx / viewport.width,
    ny: box.vy / viewport.height,
    nw: box.vw / viewport.width,
    nh: box.vh / viewport.height,
  };
}

export function toViewBox(box: NormBox, viewport: Size): ViewBox {
  return {
    vx: box.nx * viewport.width,
    vy: box.ny * viewport.height,
    vw: box.nw * viewport.width,
    vh: box.nh * viewport.height,
  };
}

/**
 * Map a view-space box onto pdf-lib draw arguments.
 *
 * The returned `rotateDeg` is COUNTER-CLOCKWISE (pdf-lib's convention) and
 * cancels out the page's own /Rotate, so the stamp appears upright to the
 * reader regardless of how the page is rotated.
 *
 * Anchor semantics: pdf-lib rotates the image about `(x, y)`, which is the
 * image's bottom-left corner BEFORE rotation — hence the per-case anchors.
 */
export function viewBoxToPdf(box: ViewBox, unrotated: Size, rotation: Rotation): DrawSpec {
  const { vx, vy, vw, vh } = box;
  const { width: W, height: H } = unrotated;

  switch (rotation) {
    case 0:
      return { x: vx, y: H - vy - vh, width: vw, height: vh, rotateDeg: 0 };
    case 90:
      return { x: vy + vh, y: vx, width: vw, height: vh, rotateDeg: 90 };
    case 180:
      return { x: W - vx, y: vy + vh, width: vw, height: vh, rotateDeg: 180 };
    case 270:
      return { x: W - vy - vh, y: H - vx, width: vw, height: vh, rotateDeg: 270 };
  }
}

/**
 * Map a point given in the stamp's own frame (u right, v up, origin at the
 * box's bottom-left) into PDF space, applying the same rotation about the
 * anchor that pdf-lib will apply when drawing.
 *
 * Needed for text: `drawText` positions by BASELINE, not by the box corner, so
 * the baseline origin has to be transformed the same way the box was.
 */
export function localToPdf(spec: DrawSpec, u: number, v: number): { x: number; y: number } {
  switch (spec.rotateDeg) {
    case 0:
      return { x: spec.x + u, y: spec.y + v };
    case 90:
      return { x: spec.x - v, y: spec.y + u };
    case 180:
      return { x: spec.x - u, y: spec.y - v };
    case 270:
      return { x: spec.x + v, y: spec.y - u };
  }
}

/** Convenience: normalised box straight to pdf-lib draw args. */
export function normBoxToPdf(box: NormBox, unrotated: Size, rotation: Rotation): DrawSpec {
  const viewport = viewportSize(unrotated, rotation);
  return viewBoxToPdf(toViewBox(box, viewport), unrotated, rotation);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Keep a normalised box fully inside the page. */
export function clampNormBox(box: NormBox): NormBox {
  const nw = clamp(box.nw, 0.01, 1);
  const nh = clamp(box.nh, 0.01, 1);
  return {
    nw,
    nh,
    nx: clamp(box.nx, 0, 1 - nw),
    ny: clamp(box.ny, 0, 1 - nh),
  };
}

/**
 * Height (normalised) that preserves a bitmap's aspect ratio for a given
 * normalised width. Needed because nx/ny are relative to different axes.
 */
export function normHeightForAspect(nw: number, viewport: Size, bitmap: Size): number {
  const widthPt = nw * viewport.width;
  const heightPt = widthPt * (bitmap.height / bitmap.width);
  return heightPt / viewport.height;
}
