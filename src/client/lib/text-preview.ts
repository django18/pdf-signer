import { context2d, createCanvas, type Bitmap } from './bitmap.ts';
import { textAspect, textFont, type TextFontKey, type TextMetrics } from './text-metrics.ts';

const PREVIEW_HEIGHT_PX = 160;

/**
 * Render a text stamp preview whose box matches the pdf-lib metrics exactly.
 *
 * Deliberately NOT trimmed: the canvas box has to correspond 1:1 to the box
 * the user drags, otherwise the preview and the stamped text would sit at
 * different offsets. The browser's font is only an approximation of the
 * embedded standard font, so the glyphs are scaled horizontally to fill the
 * authoritative width.
 */
export function renderTextPreview(
  text: string,
  fontKey: TextFontKey,
  color: string,
  metrics: TextMetrics,
): Bitmap {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('Enter some text first.');

  const heightPx = PREVIEW_HEIGHT_PX;
  const widthPx = Math.max(1, Math.round(heightPx * textAspect(metrics)));

  const canvas = createCanvas(widthPx, heightPx);
  const ctx = context2d(canvas);

  const { css, weight } = textFont(fontKey);
  const fontPx = heightPx / metrics.heightPerSize;
  ctx.font = `${weight} ${fontPx}px ${css}`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  const measured = ctx.measureText(trimmed).width;
  const baselineY = heightPx - metrics.descentPerSize * fontPx;

  if (measured > 0) {
    // Squeeze/stretch to the width pdf-lib will actually produce.
    ctx.save();
    ctx.scale(widthPx / measured, 1);
    ctx.fillText(trimmed, 0, baselineY);
    ctx.restore();
  }

  return { dataUrl: canvas.toDataURL('image/png'), widthPx, heightPx };
}
