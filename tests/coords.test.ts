import { describe, expect, it } from 'bun:test';
import {
  clampNormBox,
  localToPdf,
  normHeightForAspect,
  normalizeRotation,
  normBoxToPdf,
  toNormBox,
  toViewBox,
  viewBoxToPdf,
  viewportSize,
  type Rotation,
  type Size,
  type ViewBox,
} from '../src/client/lib/coords.ts';

const LETTER: Size = { width: 612, height: 792 };

/**
 * Independent re-implementation of the display transform used by a PDF viewer:
 * maps a point in unrotated PDF space to the on-screen (view) position.
 * Tests assert that stamping followed by this transform lands where the user
 * dropped the signature — i.e. it verifies the inverse, not the same algebra.
 */
function pdfPointToView(
  px: number,
  py: number,
  { width: W, height: H }: Size,
  rotation: Rotation,
): { dx: number; dy: number } {
  switch (rotation) {
    case 0:
      return { dx: px, dy: H - py };
    case 90:
      return { dx: py, dy: px };
    case 180:
      return { dx: W - px, dy: py };
    case 270:
      return { dx: H - py, dy: W - px };
  }
}

/** Apply a CCW rotation about an anchor, mirroring pdf-lib's drawImage matrix. */
function rotateAbout(
  anchor: { x: number; y: number },
  u: number,
  v: number,
  rotateDeg: Rotation,
): { x: number; y: number } {
  switch (rotateDeg) {
    case 0:
      return { x: anchor.x + u, y: anchor.y + v };
    case 90:
      return { x: anchor.x - v, y: anchor.y + u };
    case 180:
      return { x: anchor.x - u, y: anchor.y - v };
    case 270:
      return { x: anchor.x + v, y: anchor.y - u };
  }
}

describe('normalizeRotation', () => {
  it('passes through canonical values', () => {
    expect(normalizeRotation(0)).toBe(0);
    expect(normalizeRotation(90)).toBe(90);
    expect(normalizeRotation(180)).toBe(180);
    expect(normalizeRotation(270)).toBe(270);
  });

  it('wraps negative and oversized angles', () => {
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(360)).toBe(0);
    expect(normalizeRotation(450)).toBe(90);
    expect(normalizeRotation(-450)).toBe(270);
  });

  it('snaps off-axis angles to the nearest quarter turn', () => {
    expect(normalizeRotation(89)).toBe(90);
    expect(normalizeRotation(271)).toBe(270);
  });
});

describe('viewportSize', () => {
  it('keeps dimensions for 0 and 180', () => {
    expect(viewportSize(LETTER, 0)).toEqual(LETTER);
    expect(viewportSize(LETTER, 180)).toEqual(LETTER);
  });

  it('swaps dimensions for 90 and 270', () => {
    expect(viewportSize(LETTER, 90)).toEqual({ width: 792, height: 612 });
    expect(viewportSize(LETTER, 270)).toEqual({ width: 792, height: 612 });
  });
});

describe('normalise round-trip', () => {
  it('recovers the original view box', () => {
    const viewport = { width: 800, height: 1000 };
    const box: ViewBox = { vx: 120, vy: 340, vw: 200, vh: 60 };
    expect(toViewBox(toNormBox(box, viewport), viewport)).toEqual(box);
  });

  it('is independent of render scale', () => {
    const box: ViewBox = { vx: 61.2, vy: 79.2, vw: 122.4, vh: 39.6 };
    const at1x = toNormBox(box, LETTER);
    const at2x = toNormBox(
      { vx: box.vx * 2, vy: box.vy * 2, vw: box.vw * 2, vh: box.vh * 2 },
      { width: LETTER.width * 2, height: LETTER.height * 2 },
    );
    expect(at2x.nx).toBeCloseTo(at1x.nx, 10);
    expect(at2x.ny).toBeCloseTo(at1x.ny, 10);
    expect(at2x.nw).toBeCloseTo(at1x.nw, 10);
    expect(at2x.nh).toBeCloseTo(at1x.nh, 10);
  });
});

describe('viewBoxToPdf', () => {
  const rotations: readonly Rotation[] = [0, 90, 180, 270];
  const boxes: readonly ViewBox[] = [
    { vx: 0, vy: 0, vw: 100, vh: 50 },
    { vx: 37, vy: 211, vw: 180, vh: 64 },
    { vx: 400, vy: 500, vw: 120, vh: 40 },
  ];

  for (const rotation of rotations) {
    for (const box of boxes) {
      it(`round-trips box ${box.vx},${box.vy} at rotation ${rotation}`, () => {
        const spec = viewBoxToPdf(box, LETTER, rotation);

        // The four corners of the drawn image in PDF space.
        const corners = [
          rotateAbout(spec, 0, 0, spec.rotateDeg),
          rotateAbout(spec, spec.width, 0, spec.rotateDeg),
          rotateAbout(spec, 0, spec.height, spec.rotateDeg),
          rotateAbout(spec, spec.width, spec.height, spec.rotateDeg),
        ].map((p) => pdfPointToView(p.x, p.y, LETTER, rotation));

        const left = Math.min(...corners.map((c) => c.dx));
        const right = Math.max(...corners.map((c) => c.dx));
        const top = Math.min(...corners.map((c) => c.dy));
        const bottom = Math.max(...corners.map((c) => c.dy));

        expect(left).toBeCloseTo(box.vx, 6);
        expect(top).toBeCloseTo(box.vy, 6);
        expect(right - left).toBeCloseTo(box.vw, 6);
        expect(bottom - top).toBeCloseTo(box.vh, 6);
      });

      it(`keeps the stamp upright at rotation ${rotation} (${box.vx},${box.vy})`, () => {
        const spec = viewBoxToPdf(box, LETTER, rotation);
        const origin = rotateAbout(spec, 0, 0, spec.rotateDeg);
        const upLocal = rotateAbout(spec, 0, spec.height, spec.rotateDeg);
        const rightLocal = rotateAbout(spec, spec.width, 0, spec.rotateDeg);

        const vOrigin = pdfPointToView(origin.x, origin.y, LETTER, rotation);
        const vUp = pdfPointToView(upLocal.x, upLocal.y, LETTER, rotation);
        const vRight = pdfPointToView(rightLocal.x, rightLocal.y, LETTER, rotation);

        // Image "up" must point toward the top of the view (smaller dy).
        expect(vUp.dy).toBeLessThan(vOrigin.dy);
        expect(vUp.dx).toBeCloseTo(vOrigin.dx, 6);
        // Image "right" must point toward the right of the view (larger dx).
        expect(vRight.dx).toBeGreaterThan(vOrigin.dx);
        expect(vRight.dy).toBeCloseTo(vOrigin.dy, 6);
      });
    }
  }

  it('matches the hand-derived spec for an unrotated page', () => {
    const spec = viewBoxToPdf({ vx: 100, vy: 200, vw: 150, vh: 50 }, LETTER, 0);
    expect(spec).toEqual({ x: 100, y: 792 - 200 - 50, width: 150, height: 50, rotateDeg: 0 });
  });
});

describe('normBoxToPdf', () => {
  it('places a centred stamp at the page centre for every rotation', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const spec = normBoxToPdf(
        { nx: 0.4, ny: 0.45, nw: 0.2, nh: 0.1 },
        LETTER,
        rotation,
      );
      const viewport = viewportSize(LETTER, rotation);
      const expected = viewBoxToPdf(
        { vx: 0.4 * viewport.width, vy: 0.45 * viewport.height, vw: 0.2 * viewport.width, vh: 0.1 * viewport.height },
        LETTER,
        rotation,
      );
      expect(spec).toEqual(expected);
    }
  });
});

describe('localToPdf (text baseline placement)', () => {
  const rotations: readonly Rotation[] = [0, 90, 180, 270];
  const box: ViewBox = { vx: 120, vy: 300, vw: 160, vh: 20 };
  const descent = 4.3; // baseline sits this far above the box bottom

  for (const rotation of rotations) {
    it(`puts the baseline origin at the box's lower-left at rotation ${rotation}`, () => {
      const spec = viewBoxToPdf(box, LETTER, rotation);
      const origin = localToPdf(spec, 0, descent);
      const view = pdfPointToView(origin.x, origin.y, LETTER, rotation);

      expect(view.dx).toBeCloseTo(box.vx, 6);
      // View y grows downward, so the baseline is `descent` above the bottom.
      expect(view.dy).toBeCloseTo(box.vy + box.vh - descent, 6);
    });

    it(`advances text to the right on screen at rotation ${rotation}`, () => {
      const spec = viewBoxToPdf(box, LETTER, rotation);
      const start = localToPdf(spec, 0, descent);
      const end = localToPdf(spec, box.vw, descent);

      const viewStart = pdfPointToView(start.x, start.y, LETTER, rotation);
      const viewEnd = pdfPointToView(end.x, end.y, LETTER, rotation);

      expect(viewEnd.dx).toBeCloseTo(box.vx + box.vw, 6);
      expect(viewEnd.dy).toBeCloseTo(viewStart.dy, 6);
    });
  }

  it('agrees with the box anchor when the offset is zero', () => {
    for (const rotation of rotations) {
      const spec = viewBoxToPdf(box, LETTER, rotation);
      expect(localToPdf(spec, 0, 0)).toEqual({ x: spec.x, y: spec.y });
    }
  });
});

describe('clampNormBox', () => {
  it('pulls an overhanging box back inside the page', () => {
    expect(clampNormBox({ nx: 0.95, ny: 0.98, nw: 0.2, nh: 0.1 })).toEqual({
      nx: 0.8,
      ny: 0.9,
      nw: 0.2,
      nh: 0.1,
    });
  });

  it('rejects negative positions', () => {
    const out = clampNormBox({ nx: -0.5, ny: -2, nw: 0.3, nh: 0.3 });
    expect(out.nx).toBe(0);
    expect(out.ny).toBe(0);
  });

  it('enforces a minimum size', () => {
    const out = clampNormBox({ nx: 0.1, ny: 0.1, nw: 0, nh: -1 });
    expect(out.nw).toBe(0.01);
    expect(out.nh).toBe(0.01);
  });
});

describe('normHeightForAspect', () => {
  it('preserves the bitmap aspect ratio in page points', () => {
    const viewport = { width: 612, height: 792 };
    const bitmap = { width: 400, height: 100 }; // 4:1
    const nh = normHeightForAspect(0.25, viewport, bitmap);

    const widthPt = 0.25 * viewport.width;
    const heightPt = nh * viewport.height;
    expect(widthPt / heightPt).toBeCloseTo(4, 8);
  });
});
