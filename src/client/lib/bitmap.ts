/**
 * Canvas helpers for turning strokes, typed text and uploaded images into
 * transparent-background PNGs suitable for stamping.
 */

export interface Bitmap {
  readonly dataUrl: string;
  readonly widthPx: number;
  readonly heightPx: number;
}

const TRIM_PADDING_PX = 6;

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  return canvas;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D rendering is unavailable in this browser.');
  return ctx;
}

/**
 * Crop away fully transparent margins. Without this the stamp carries the
 * whole drawing pad's empty space, so the visible ink never matches the
 * placement box the user drags on the page.
 */
export function trimTransparent(source: HTMLCanvasElement, padding = TRIM_PADDING_PX): Bitmap {
  const ctx = context2d(source);
  const { width, height } = source;
  const { data } = ctx.getImageData(0, 0, width, height);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x) * 4 + 3] ?? 0;
      if (alpha === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < 0) throw new Error('Nothing was drawn.');

  const left = Math.max(0, minX - padding);
  const top = Math.max(0, minY - padding);
  const right = Math.min(width, maxX + 1 + padding);
  const bottom = Math.min(height, maxY + 1 + padding);

  const out = createCanvas(right - left, bottom - top);
  context2d(out).drawImage(source, left, top, out.width, out.height, 0, 0, out.width, out.height);

  return { dataUrl: out.toDataURL('image/png'), widthPx: out.width, heightPx: out.height };
}

export interface TypedSignatureOptions {
  readonly text: string;
  readonly fontFamily: string;
  readonly color: string;
}

/** Render typed text at high resolution so the stamp stays sharp when scaled. */
export function renderTypedSignature({ text, fontFamily, color }: TypedSignatureOptions): Bitmap {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('Type your name first.');

  const fontSize = 160;
  const font = `${fontSize}px ${fontFamily}`;

  const measureCtx = context2d(createCanvas(1, 1));
  measureCtx.font = font;
  const metrics = measureCtx.measureText(trimmed);

  // Generous margins: script fonts overshoot their reported advance width.
  const canvas = createCanvas(metrics.width + fontSize, fontSize * 2.4);
  const ctx = context2d(canvas);
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(trimmed, canvas.width / 2, canvas.height / 2);

  return trimTransparent(canvas);
}

/**
 * Load an uploaded image and, for photographed signatures on paper, optionally
 * knock out the light background so the stamp does not paint a white box over
 * the document text underneath.
 */
export async function bitmapFromFile(file: File, removeBackground: boolean): Promise<Bitmap> {
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const canvas = createCanvas(image.naturalWidth, image.naturalHeight);
    const ctx = context2d(canvas);
    ctx.drawImage(image, 0, 0);

    if (removeBackground) knockOutLightPixels(ctx, canvas.width, canvas.height);

    return trimTransparent(canvas, removeBackground ? TRIM_PADDING_PX : 0);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('That image could not be read.'));
    image.src = src;
  });
}

/** Map near-white pixels to transparent, and darken what remains. */
function knockOutLightPixels(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const imageData = ctx.getImageData(0, 0, width, height);
  const { data } = imageData;
  const upperCut = 235;
  const lowerCut = 120;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;

    if (luminance >= upperCut) {
      data[i + 3] = 0;
    } else if (luminance > lowerCut) {
      // Feather the edge so strokes keep smooth anti-aliased boundaries.
      const alpha = (upperCut - luminance) / (upperCut - lowerCut);
      data[i + 3] = Math.round(255 * alpha);
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

export { createCanvas, context2d };
