import { useCallback, useEffect, useRef, useState } from 'react';
import { context2d, trimTransparent, type Bitmap } from '../lib/bitmap.ts';

interface Point {
  readonly x: number;
  readonly y: number;
}

type Stroke = readonly Point[];

interface DrawPadProps {
  readonly color: string;
  readonly thickness: number;
  readonly onReady: (bitmap: Bitmap | null) => void;
}

const PAD_WIDTH = 700;
const PAD_HEIGHT = 240;

/** Free-hand signature canvas with undo/clear, mouse + touch + stylus. */
export function DrawPad({ color, thickness, onReady }: DrawPadProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState<readonly Stroke[]>([]);
  const activeStroke = useRef<Point[] | null>(null);

  const paint = useCallback(
    (allStrokes: readonly Stroke[], inProgress: Stroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = context2d(canvas);

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = thickness;

      const toDraw = inProgress ? [...allStrokes, inProgress] : allStrokes;
      for (const stroke of toDraw) {
        if (stroke.length === 0) continue;

        ctx.beginPath();
        if (stroke.length === 1) {
          // A tap should still leave a dot.
          const only = stroke[0]!;
          ctx.arc(only.x, only.y, thickness / 2, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          continue;
        }

        ctx.moveTo(stroke[0]!.x, stroke[0]!.y);
        // Quadratic midpoint smoothing removes the polygonal look of raw moves.
        for (let i = 1; i < stroke.length - 1; i += 1) {
          const current = stroke[i]!;
          const next = stroke[i + 1]!;
          ctx.quadraticCurveTo(
            current.x,
            current.y,
            (current.x + next.x) / 2,
            (current.y + next.y) / 2,
          );
        }
        const last = stroke[stroke.length - 1]!;
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
      }
    },
    [color, thickness],
  );

  useEffect(() => {
    paint(strokes, null);
  }, [paint, strokes]);

  // Publish the trimmed bitmap whenever the drawing settles.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || strokes.length === 0) {
      onReady(null);
      return;
    }
    try {
      onReady(trimTransparent(canvas));
    } catch {
      onReady(null);
    }
  }, [strokes, onReady, color, thickness]);

  const pointFromEvent = (event: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    activeStroke.current = [pointFromEvent(event)];
    paint(strokes, activeStroke.current);
  };

  const handleMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeStroke.current) return;
    activeStroke.current = [...activeStroke.current, pointFromEvent(event)];
    paint(strokes, activeStroke.current);
  };

  const handleUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeStroke.current) return;
    const finished = activeStroke.current;
    activeStroke.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    setStrokes((previous) => [...previous, finished]);
  };

  return (
    <div className="draw-pad">
      <canvas
        ref={canvasRef}
        width={PAD_WIDTH}
        height={PAD_HEIGHT}
        className="draw-pad__canvas"
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerCancel={handleUp}
        aria-label="Signature drawing area"
      />
      {strokes.length === 0 && <p className="draw-pad__hint">Draw your signature here</p>}
      <div className="draw-pad__actions">
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => setStrokes((s) => s.slice(0, -1))}
          disabled={strokes.length === 0}
        >
          Undo
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => setStrokes([])}
          disabled={strokes.length === 0}
        >
          Clear
        </button>
      </div>
    </div>
  );
}
