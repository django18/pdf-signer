import { isTextAsset, type Placement, type SignatureAsset, type TextAssetKind } from '../types.ts';

interface SidebarProps {
  readonly assets: readonly SignatureAsset[];
  readonly placements: readonly Placement[];
  readonly placingAssetId: string | null;
  readonly pageCount: number;
  readonly onAdd: () => void;
  readonly onAddText: (mode: TextAssetKind) => void;
  readonly onArm: (assetId: string | null) => void;
  readonly onRemoveAsset: (assetId: string) => void;
  readonly onJumpTo: (placement: Placement) => void;
  readonly onDeletePlacement: (id: string) => void;
  /** Extra panels rendered between the stamp sections and the placed list. */
  readonly children?: React.ReactNode;
}

export function Sidebar({
  assets,
  placements,
  placingAssetId,
  pageCount,
  onAdd,
  onAddText,
  onArm,
  onRemoveAsset,
  onJumpTo,
  onDeletePlacement,
  children,
}: SidebarProps) {
  const signatures = assets.filter((asset) => !isTextAsset(asset));
  const texts = assets.filter(isTextAsset);

  const renderAssets = (list: readonly SignatureAsset[]) => (
    <ul className="asset-list">
      {list.map((asset) => {
        const armed = placingAssetId === asset.id;
        const uses = placements.filter((p) => p.assetId === asset.id).length;
        return (
          <li key={asset.id} className={`asset ${armed ? 'is-armed' : ''}`}>
            <button
              type="button"
              className="asset__pick"
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData('application/x-signature-id', asset.id);
                event.dataTransfer.effectAllowed = 'copy';
                onArm(asset.id);
              }}
              onClick={() => onArm(armed ? null : asset.id)}
              aria-pressed={armed}
              title="Click to arm, then click a page. Or drag straight onto the page."
            >
              <img src={asset.dataUrl} alt={asset.label} />
            </button>
            <div className="asset__meta">
              <span className="asset__label">{asset.label}</span>
              <span className="muted">{uses === 0 ? 'Not placed' : `Placed ${uses}×`}</span>
            </div>
            <button
              type="button"
              className="btn btn--icon"
              aria-label={`Delete ${asset.label}`}
              onClick={() => onRemoveAsset(asset.id)}
            >
              ×
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <aside className="sidebar">
      <div className="sidebar__section">
        <div className="sidebar__head">
          <h2>Signatures</h2>
          <button type="button" className="btn btn--primary btn--sm" onClick={onAdd}>
            + New
          </button>
        </div>

        {signatures.length === 0 ? (
          <p className="muted">Create a signature, then click a page to place it.</p>
        ) : (
          renderAssets(signatures)
        )}
      </div>

      <div className="sidebar__section">
        <div className="sidebar__head">
          <h2>Date &amp; text</h2>
          <div className="btn-group">
            <button type="button" className="btn btn--sm" onClick={() => onAddText('date')}>
              + Date
            </button>
            <button type="button" className="btn btn--sm" onClick={() => onAddText('text')}>
              + Text
            </button>
          </div>
        </div>

        {texts.length === 0 ? (
          <p className="muted">Add a date or a line of text. Stamped as real, selectable text.</p>
        ) : (
          renderAssets(texts)
        )}
      </div>

      {placingAssetId && (
        <p className="hint">
          Click anywhere on a page to drop it.{' '}
          <button type="button" className="link" onClick={() => onArm(null)}>
            Cancel
          </button>
        </p>
      )}

      {children}

      <div className="sidebar__section">
        <h2>Placed ({placements.length})</h2>
        {placements.length === 0 && <p className="muted">Nothing placed yet.</p>}
        <ul className="placement-list">
          {[...placements]
            .sort((a, b) => a.pageIndex - b.pageIndex || a.ny - b.ny)
            .map((placement) => {
              const asset = assets.find((item) => item.id === placement.assetId);
              return (
                <li key={placement.id}>
                  <button type="button" className="link" onClick={() => onJumpTo(placement)}>
                    Page {placement.pageIndex + 1} of {pageCount}
                    {asset && <span className="muted"> — {asset.label}</span>}
                  </button>
                  <button
                    type="button"
                    className="btn btn--icon"
                    aria-label="Remove placement"
                    onClick={() => onDeletePlacement(placement.id)}
                  >
                    ×
                  </button>
                </li>
              );
            })}
        </ul>
      </div>
    </aside>
  );
}
