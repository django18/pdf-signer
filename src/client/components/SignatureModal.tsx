import { useCallback, useEffect, useState } from 'react';
import { DrawPad } from './DrawPad.tsx';
import { bitmapFromFile, renderTypedSignature, type Bitmap } from '../lib/bitmap.ts';
import { makeId } from '../lib/id.ts';
import { ImageFileSchema, type BitmapAsset, type BitmapAssetKind } from '../types.ts';

interface SignatureModalProps {
  readonly onClose: () => void;
  readonly onCreate: (asset: BitmapAsset) => void;
}

const INK_COLORS = [
  { label: 'Black', value: '#111111' },
  { label: 'Blue', value: '#1d4ed8' },
] as const;

/** macOS/Windows script faces, with generic fallbacks so nothing renders blank. */
const SIGNATURE_FONTS = [
  { label: 'Roundhand', value: '"Snell Roundhand", "Segoe Script", cursive' },
  { label: 'Brush', value: '"Brush Script MT", "Bradley Hand", cursive' },
  { label: 'Formal', value: '"Zapfino", "Palatino Linotype", cursive' },
  { label: 'Print', value: '"Helvetica Neue", Arial, sans-serif' },
] as const;

export function SignatureModal({ onClose, onCreate }: SignatureModalProps) {
  const [tab, setTab] = useState<BitmapAssetKind>('draw');
  const [color, setColor] = useState<string>(INK_COLORS[0].value);
  const [thickness, setThickness] = useState(4);

  const [drawn, setDrawn] = useState<Bitmap | null>(null);
  const [typedText, setTypedText] = useState('');
  const [fontFamily, setFontFamily] = useState<string>(SIGNATURE_FONTS[0].value);
  const [uploaded, setUploaded] = useState<Bitmap | null>(null);
  const [removeBackground, setRemoveBackground] = useState(true);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Re-run background removal whenever the toggle changes, not just on pick.
  useEffect(() => {
    if (!pendingFile) return;
    let cancelled = false;
    bitmapFromFile(pendingFile, removeBackground)
      .then((bitmap) => {
        if (!cancelled) {
          setUploaded(bitmap);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setUploaded(null);
          setError(err instanceof Error ? err.message : 'That image could not be read.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pendingFile, removeBackground]);

  const handleFile = useCallback((file: File | undefined) => {
    if (!file) return;
    const parsed = ImageFileSchema.safeParse({ name: file.name, size: file.size, type: file.type });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'That image cannot be used.');
      setPendingFile(null);
      setUploaded(null);
      return;
    }
    setError(null);
    setPendingFile(file);
  }, []);

  const buildAsset = (): BitmapAsset | null => {
    try {
      if (tab === 'draw') {
        if (!drawn) throw new Error('Draw your signature first.');
        return { id: makeId('sig'), kind: 'draw', label: 'Drawn signature', ...drawn };
      }
      if (tab === 'type') {
        const bitmap = renderTypedSignature({ text: typedText, fontFamily, color });
        return { id: makeId('sig'), kind: 'type', label: typedText.trim(), ...bitmap };
      }
      if (!uploaded) throw new Error('Choose an image first.');
      return { id: makeId('sig'), kind: 'upload', label: pendingFile?.name ?? 'Uploaded image', ...uploaded };
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create that signature.');
      return null;
    }
  };

  const handleSubmit = () => {
    const asset = buildAsset();
    if (asset) onCreate(asset);
  };

  const canSubmit =
    (tab === 'draw' && drawn !== null) ||
    (tab === 'type' && typedText.trim().length > 0) ||
    (tab === 'upload' && uploaded !== null);

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Create a signature"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="modal__head">
          <h2>Create a signature</h2>
          <button type="button" className="btn btn--icon" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <nav className="tabs" role="tablist">
          {(['draw', 'type', 'upload'] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`tabs__tab ${tab === key ? 'is-active' : ''}`}
              onClick={() => {
                setTab(key);
                setError(null);
              }}
            >
              {key === 'draw' ? 'Draw' : key === 'type' ? 'Type' : 'Upload'}
            </button>
          ))}
        </nav>

        <div className="modal__body">
          {tab === 'draw' && (
            <>
              <div className="field-row">
                <ColorPicker color={color} onChange={setColor} />
                <label className="field">
                  <span>Thickness</span>
                  <input
                    type="range"
                    min={2}
                    max={10}
                    value={thickness}
                    onChange={(event) => setThickness(Number(event.target.value))}
                  />
                </label>
              </div>
              <DrawPad color={color} thickness={thickness} onReady={setDrawn} />
            </>
          )}

          {tab === 'type' && (
            <>
              <div className="field-row">
                <ColorPicker color={color} onChange={setColor} />
                <label className="field">
                  <span>Style</span>
                  <select value={fontFamily} onChange={(event) => setFontFamily(event.target.value)}>
                    {SIGNATURE_FONTS.map((font) => (
                      <option key={font.label} value={font.value}>
                        {font.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <input
                className="input input--lg"
                value={typedText}
                onChange={(event) => setTypedText(event.target.value)}
                placeholder="Type your full name"
                maxLength={80}
                autoFocus
              />
              <div
                className="type-preview"
                style={{ fontFamily, color }}
                aria-label="Signature preview"
              >
                {typedText.trim() || 'Preview'}
              </div>
            </>
          )}

          {tab === 'upload' && (
            <>
              <label className="field field--inline">
                <input
                  type="checkbox"
                  checked={removeBackground}
                  onChange={(event) => setRemoveBackground(event.target.checked)}
                />
                <span>Remove white background (for photos of paper)</span>
              </label>
              <input
                type="file"
                accept="image/png,image/jpeg"
                onChange={(event) => handleFile(event.target.files?.[0])}
              />
              {uploaded && (
                <div className="upload-preview">
                  <img src={uploaded.dataUrl} alt="Uploaded signature preview" />
                </div>
              )}
            </>
          )}

          {error && <p className="error" role="alert">{error}</p>}
        </div>

        <footer className="modal__foot">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={handleSubmit} disabled={!canSubmit}>
            Add signature
          </button>
        </footer>
      </div>
    </div>
  );
}

function ColorPicker({ color, onChange }: { color: string; onChange: (value: string) => void }) {
  return (
    <div className="field">
      <span>Ink</span>
      <div className="swatches">
        {INK_COLORS.map((ink) => (
          <button
            key={ink.value}
            type="button"
            className={`swatch ${color === ink.value ? 'is-active' : ''}`}
            style={{ background: ink.value }}
            onClick={() => onChange(ink.value)}
            aria-label={ink.label}
            aria-pressed={color === ink.value}
          />
        ))}
      </div>
    </div>
  );
}
