import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Dropzone } from './components/Dropzone.tsx';
import { PdfPage } from './components/PdfPage.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { SignatureModal } from './components/SignatureModal.tsx';
import { TextModal } from './components/TextModal.tsx';
import { clampNormBox, normHeightForAspect } from './lib/coords.ts';
import { makeId } from './lib/id.ts';
import { loadPdfBytes, loadPdfFile } from './lib/pdf-render.ts';
import { replaceText } from './lib/pdf/text-edit.ts';
import { FindReplace } from './components/FindReplace.tsx';
import { downloadBytes, signedFileName, stampPdf } from './lib/stamp.ts';
import { isTextAsset, type LoadedPdf, type Placement, type SignatureAsset, type TextAssetKind } from './types.ts';

const DEFAULT_STAMP_WIDTH = 0.22; // fraction of page width
// Text reads best at a smaller default than a signature, which is a wide mark.
const DEFAULT_TEXT_HEIGHT = 0.018; // fraction of page height
const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export function App() {
  const [pdf, setPdf] = useState<LoadedPdf | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [assets, setAssets] = useState<readonly SignatureAsset[]>([]);
  const [placements, setPlacements] = useState<readonly Placement[]>([]);
  const [placingAssetId, setPlacingAssetId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [textModalMode, setTextModalMode] = useState<TextAssetKind | null>(null);
  // Previous document states, so an edit can be undone.
  const [history, setHistory] = useState<readonly Uint8Array[]>([]);
  const [editing, setEditing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const assetsById = useMemo(
    () => new Map(assets.map((asset) => [asset.id, asset])),
    [assets],
  );

  // Release pdf.js worker resources when the document is swapped or unmounted.
  useEffect(() => () => void doc?.destroy(), [doc]);

  const handleFile = useCallback(
    async (file: File) => {
      setBusy(true);
      setLoadError(null);
      try {
        const loaded = await loadPdfFile(file);
        setPdf(loaded.pdf);
        setDoc(loaded.doc);
        setPlacements([]);
        setSelectedId(null);
        setPlacingAssetId(null);
        setSaveError(null);
        setHistory([]);
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : 'That file could not be opened.');
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const handlePlace = useCallback(
    (pageIndex: number, nx: number, ny: number) => {
      const assetId = placingAssetId;
      const asset = assetId ? assetsById.get(assetId) : undefined;
      const page = pdf?.pages[pageIndex];
      if (!asset || !assetId || !page) return;

      const viewport = { width: page.viewWidthPt, height: page.viewHeightPt };
      const bitmap = { width: asset.widthPx, height: asset.heightPx };

      // Text is sized from a target line height; signatures from a target width.
      const nw = isTextAsset(asset)
        ? (DEFAULT_TEXT_HEIGHT * viewport.height * (bitmap.width / bitmap.height)) / viewport.width
        : DEFAULT_STAMP_WIDTH;
      const nh = normHeightForAspect(nw, viewport, bitmap);

      // Drop centred on the cursor — that is where the user is looking.
      const box = clampNormBox({ nx: nx - nw / 2, ny: ny - nh / 2, nw, nh });
      const placement: Placement = { id: makeId('pl'), assetId, pageIndex, ...box };

      setPlacements((previous) => [...previous, placement]);
      setSelectedId(placement.id);
      setPlacingAssetId(null);
    },
    [assetsById, pdf, placingAssetId],
  );

  const handleChange = useCallback(
    (id: string, next: Pick<Placement, 'nx' | 'ny' | 'nw' | 'nh'>) => {
      setPlacements((previous) =>
        previous.map((item) => (item.id === id ? { ...item, ...next } : item)),
      );
    },
    [],
  );

  const handleDeletePlacement = useCallback((id: string) => {
    setPlacements((previous) => previous.filter((item) => item.id !== id));
    setSelectedId((current) => (current === id ? null : current));
  }, []);

  const handleRemoveAsset = useCallback((assetId: string) => {
    setAssets((previous) => previous.filter((asset) => asset.id !== assetId));
    setPlacements((previous) => previous.filter((item) => item.assetId !== assetId));
    setPlacingAssetId((current) => (current === assetId ? null : current));
  }, []);

  const handleCreateAsset = useCallback((asset: SignatureAsset) => {
    setAssets((previous) => [...previous, asset]);
    setPlacingAssetId(asset.id);
    setModalOpen(false);
    setTextModalMode(null);
  }, []);

  const handleJumpTo = useCallback((placement: Placement) => {
    document
      .querySelector(`[data-page="${placement.pageIndex + 1}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setSelectedId(placement.id);
  }, []);

  /**
   * Apply a find-and-replace and swap in the edited document.
   *
   * Placements survive because they are stored in normalised page coordinates
   * and the edit never changes the page count or page sizes.
   */
  const handleReplace = useCallback(
    async (
      search: string,
      replacement: string,
      caseSensitive: boolean,
      ids: readonly string[],
    ) => {
      if (!pdf) return;
      setEditing(true);
      setSaveError(null);
      try {
        const result = await replaceText(pdf.bytes, { search, replacement, caseSensitive }, ids);
        if (result.replaced === 0) return;

        const previous = pdf.bytes;
        const loaded = await loadPdfBytes(result.bytes, pdf.fileName);
        setHistory((stack) => [...stack, previous]);
        setPdf(loaded.pdf);
        setDoc(loaded.doc);
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : 'That text could not be replaced.');
      } finally {
        setEditing(false);
      }
    },
    [pdf],
  );

  const handleUndo = useCallback(async () => {
    const previous = history[history.length - 1];
    if (!previous || !pdf) return;
    setEditing(true);
    try {
      const loaded = await loadPdfBytes(previous, pdf.fileName);
      setHistory((stack) => stack.slice(0, -1));
      setPdf(loaded.pdf);
      setDoc(loaded.doc);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'That edit could not be undone.');
    } finally {
      setEditing(false);
    }
  }, [history, pdf]);

  const handleJumpToPage = useCallback((pageIndex: number) => {
    document
      .querySelector(`[data-page="${pageIndex + 1}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  const handleSave = useCallback(async () => {
    if (!pdf) return;
    setSaving(true);
    setSaveError(null);
    try {
      const bytes = await stampPdf({ pdfBytes: pdf.bytes, assets, placements });
      downloadBytes(bytes, signedFileName(pdf.fileName));
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'The signed PDF could not be created.');
    } finally {
      setSaving(false);
    }
  }, [assets, pdf, placements]);

  // Escape cancels an armed placement; Delete removes the selected stamp.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;

      if (event.key === 'Escape') {
        setPlacingAssetId(null);
        setSelectedId(null);
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        event.preventDefault();
        handleDeletePlacement(selectedId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleDeletePlacement, selectedId]);

  if (!pdf || !doc) {
    return (
      <main className="shell shell--empty">
        <header className="masthead">
          <h1>PDF Signer</h1>
          <p className="muted">Draw or type a signature, drop it anywhere, download the signed file.</p>
        </header>
        <Dropzone onFile={handleFile} error={loadError} busy={busy} />
      </main>
    );
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar__title">
          <strong>{pdf.fileName}</strong>
          <span className="muted">{pdf.pages.length} pages</span>
        </div>

        <div className="topbar__actions">
          <label className="field field--inline">
            <span>Zoom</span>
            <select value={scale} onChange={(event) => setScale(Number(event.target.value))}>
              {ZOOM_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {Math.round(level * 100)}%
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              setPdf(null);
              setDoc(null);
              setPlacements([]);
            }}
          >
            Close
          </button>

          <button
            type="button"
            className="btn btn--primary"
            onClick={handleSave}
            disabled={saving || (placements.length === 0 && history.length === 0)}
          >
            {saving ? 'Preparing…' : placements.length === 0 ? 'Download edited PDF' : 'Download signed PDF'}
          </button>
        </div>
      </header>

      {saveError && <p className="error error--bar" role="alert">{saveError}</p>}

      <div className="workspace">
        <Sidebar
          assets={assets}
          placements={placements}
          placingAssetId={placingAssetId}
          pageCount={pdf.pages.length}
          onAdd={() => setModalOpen(true)}
          onAddText={setTextModalMode}
          onArm={setPlacingAssetId}
          onRemoveAsset={handleRemoveAsset}
          onJumpTo={handleJumpTo}
          onDeletePlacement={handleDeletePlacement}
        >
          <FindReplace
            pdfBytes={pdf.bytes}
            busy={editing}
            canUndo={history.length > 0}
            onReplace={handleReplace}
            onUndo={() => void handleUndo()}
            onJumpToPage={handleJumpToPage}
          />
        </Sidebar>

        <main className="viewer">
          {pdf.pages.map((geometry) => (
            <PdfPage
              key={geometry.pageIndex}
              doc={doc}
              geometry={geometry}
              scale={scale}
              placements={placements.filter((p) => p.pageIndex === geometry.pageIndex)}
              assetsById={assetsById}
              selectedId={selectedId}
              placingAssetId={placingAssetId}
              onPlace={handlePlace}
              onSelect={setSelectedId}
              onChange={handleChange}
              onDelete={handleDeletePlacement}
            />
          ))}
        </main>
      </div>

      {modalOpen && (
        <SignatureModal onClose={() => setModalOpen(false)} onCreate={handleCreateAsset} />
      )}

      {textModalMode && (
        <TextModal
          initialMode={textModalMode}
          onClose={() => setTextModalMode(null)}
          onCreate={handleCreateAsset}
        />
      )}
    </div>
  );
}
