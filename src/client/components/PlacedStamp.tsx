import { useRef } from 'react';
import { clampNormBox } from '../lib/coords.ts';
import type { Placement, SignatureAsset } from '../types.ts';

interface PlacedStampProps {
  readonly placement: Placement;
  readonly asset: SignatureAsset;
  readonly selected: boolean;
  /** Rendered page size in CSS pixels — the drag surface. */
  readonly pageWidthPx: number;
  readonly pageHeightPx: number;
  readonly onSelect: (id: string) => void;
  readonly onChange: (id: string, next: Pick<Placement, 'nx' | 'ny' | 'nw' | 'nh'>) => void;
  readonly onDelete: (id: string) => void;
}

type Gesture =
  | { readonly mode: 'move'; readonly grabDx: number; readonly grabDy: number }
  | { readonly mode: 'resize'; readonly aspect: number };

const NUDGE_STEP = 0.004;

export function PlacedStamp({
  placement,
  asset,
  selected,
  pageWidthPx,
  pageHeightPx,
  onSelect,
  onChange,
  onDelete,
}: PlacedStampProps) {
  const gesture = useRef<Gesture | null>(null);

  const startMove = (event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    onSelect(placement.id);
    event.currentTarget.setPointerCapture(event.pointerId);

    const pageRect = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!pageRect) return;
    gesture.current = {
      mode: 'move',
      grabDx: (event.clientX - pageRect.left) / pageRect.width - placement.nx,
      grabDy: (event.clientY - pageRect.top) / pageRect.height - placement.ny,
    };
  };

  const startResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onSelect(placement.id);
    event.currentTarget.setPointerCapture(event.pointerId);
    // Aspect in CSS pixels, so resizing never distorts the signature.
    gesture.current = {
      mode: 'resize',
      aspect: (placement.nh * pageHeightPx) / (placement.nw * pageWidthPx),
    };
  };

  const handleMove = (event: React.PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active) return;

    const host = event.currentTarget.closest('.pdf-page__overlay');
    const pageRect = host?.getBoundingClientRect();
    if (!pageRect) return;

    const pointerNx = (event.clientX - pageRect.left) / pageRect.width;
    const pointerNy = (event.clientY - pageRect.top) / pageRect.height;

    if (active.mode === 'move') {
      onChange(
        placement.id,
        clampNormBox({
          nx: pointerNx - active.grabDx,
          ny: pointerNy - active.grabDy,
          nw: placement.nw,
          nh: placement.nh,
        }),
      );
      return;
    }

    const nw = Math.max(0.02, pointerNx - placement.nx);
    const nh = (nw * pageWidthPx * active.aspect) / pageHeightPx;
    onChange(placement.id, clampNormBox({ nx: placement.nx, ny: placement.ny, nw, nh }));
  };

  const endGesture = (event: React.PointerEvent<HTMLElement>) => {
    gesture.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? NUDGE_STEP * 5 : NUDGE_STEP;
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };

    const delta = deltas[event.key];
    if (delta) {
      event.preventDefault();
      onChange(
        placement.id,
        clampNormBox({
          nx: placement.nx + delta[0],
          ny: placement.ny + delta[1],
          nw: placement.nw,
          nh: placement.nh,
        }),
      );
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onDelete(placement.id);
    }
  };

  return (
    <div
      className={`stamp ${selected ? 'is-selected' : ''}`}
      style={{
        left: `${placement.nx * 100}%`,
        top: `${placement.ny * 100}%`,
        width: `${placement.nw * 100}%`,
        height: `${placement.nh * 100}%`,
      }}
      tabIndex={0}
      role="button"
      aria-label={`${asset.label} on page ${placement.pageIndex + 1}. Arrow keys move, Delete removes.`}
      onPointerDown={startMove}
      onPointerMove={handleMove}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onKeyDown={handleKeyDown}
      onFocus={() => onSelect(placement.id)}
    >
      <img src={asset.dataUrl} alt="" draggable={false} />

      {selected && (
        <>
          <button
            type="button"
            className="stamp__delete"
            aria-label="Remove signature"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onDelete(placement.id)}
          >
            ×
          </button>
          <button
            type="button"
            className="stamp__handle"
            aria-label="Resize signature"
            onPointerDown={startResize}
            onPointerMove={handleMove}
            onPointerUp={endGesture}
            onPointerCancel={endGesture}
          />
        </>
      )}
    </div>
  );
}
