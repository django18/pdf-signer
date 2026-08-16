import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PlacedStamp } from './PlacedStamp.tsx';
import { renderPage } from '../lib/pdf-render.ts';
import { useNearViewport } from '../lib/useNearViewport.ts';
import type { PageGeometry, Placement, SignatureAsset } from '../types.ts';

interface PdfPageProps {
  readonly doc: PDFDocumentProxy;
  readonly geometry: PageGeometry;
  readonly scale: number;
  readonly placements: readonly Placement[];
  readonly assetsById: ReadonlyMap<string, SignatureAsset>;
  readonly selectedId: string | null;
  readonly placingAssetId: string | null;
  readonly onPlace: (pageIndex: number, nx: number, ny: number) => void;
  readonly onSelect: (id: string | null) => void;
  readonly onChange: (id: string, next: Pick<Placement, 'nx' | 'ny' | 'nw' | 'nh'>) => void;
  readonly onDelete: (id: string) => void;
}

export function PdfPage({
  doc,
  geometry,
  scale,
  placements,
  assetsById,
  selectedId,
  placingAssetId,
  onPlace,
  onSelect,
  onChange,
  onDelete,
}: PdfPageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  const widthPx = geometry.viewWidthPt * scale;
  const heightPx = geometry.viewHeightPt * scale;

  // Only rasterise pages near the viewport; a 300-page PDF would otherwise
  // allocate hundreds of full-size canvases up front.
  const visible = useNearViewport(hostRef);

  useEffect(() => {
    if (!visible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const controller = new AbortController();
    renderPage({ doc, pageIndex: geometry.pageIndex, canvas, scale, signal: controller.signal })
      .then(() => setError(null))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'This page could not be rendered.');
        }
      });

    return () => controller.abort();
  }, [doc, geometry.pageIndex, scale, visible]);

  const handleOverlayDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;

    if (!placingAssetId) {
      onSelect(null);
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    onPlace(
      geometry.pageIndex,
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
    );
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    const assetId = event.dataTransfer.getData('application/x-signature-id');
    if (!assetId) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    onPlace(
      geometry.pageIndex,
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
      );
  };

  return (
    <section className="pdf-page" ref={hostRef} data-page={geometry.pageIndex + 1}>
      <div className="pdf-page__label">
        Page {geometry.pageIndex + 1}
        {geometry.rotation !== 0 && <span className="badge">rotated {geometry.rotation}°</span>}
      </div>

      <div className="pdf-page__frame" style={{ width: widthPx, height: heightPx }}>
        <canvas ref={canvasRef} className="pdf-page__canvas" />
        {!visible && <div className="pdf-page__skeleton" />}
        {error && <p className="error error--overlay" role="alert">{error}</p>}

        <div
          className={`pdf-page__overlay ${placingAssetId ? 'is-placing' : ''}`}
          onPointerDown={handleOverlayDown}
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
        >
          {placements.map((placement) => {
            const asset = assetsById.get(placement.assetId);
            if (!asset) return null;
            return (
              <PlacedStamp
                key={placement.id}
                placement={placement}
                asset={asset}
                selected={selectedId === placement.id}
                pageWidthPx={widthPx}
                pageHeightPx={heightPx}
                onSelect={onSelect}
                onChange={onChange}
                onDelete={onDelete}
              />
            );
          })}
        </div>
      </div>
    </section>
  );
}
