import { useEffect, useMemo, useState } from 'react';
import {
  DATE_FORMATS,
  formatDate,
  parseIsoDate,
  toIsoDate,
  todayParts,
  type DateFormatKey,
} from '../lib/date-format.ts';
import { measureText, TEXT_FONTS, type TextFontKey, type TextMetrics } from '../lib/text-metrics.ts';
import { renderTextPreview } from '../lib/text-preview.ts';
import { makeId } from '../lib/id.ts';
import type { TextAsset, TextAssetKind } from '../types.ts';

interface TextModalProps {
  readonly initialMode: TextAssetKind;
  readonly onClose: () => void;
  readonly onCreate: (asset: TextAsset) => void;
}

const INK_COLORS = [
  { label: 'Black', value: '#111111' },
  { label: 'Blue', value: '#1d4ed8' },
] as const;

export function TextModal({ initialMode, onClose, onCreate }: TextModalProps) {
  const [mode, setMode] = useState<TextAssetKind>(initialMode);
  const [isoDate, setIsoDate] = useState(() => toIsoDate(todayParts()));
  const [dateFormat, setDateFormat] = useState<DateFormatKey>(DATE_FORMATS[0].key);
  const [freeText, setFreeText] = useState('');
  const [fontKey, setFontKey] = useState<TextFontKey>(TEXT_FONTS[0].key);
  const [color, setColor] = useState<string>(INK_COLORS[0].value);
  const [metrics, setMetrics] = useState<TextMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);

  const value = useMemo(() => {
    if (mode === 'text') return freeText.trim();
    const parts = parseIsoDate(isoDate);
    return parts ? formatDate(parts, dateFormat) : '';
  }, [dateFormat, freeText, isoDate, mode]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Metrics come from the embedded PDF font, so they load asynchronously.
  useEffect(() => {
    if (!value) {
      setMetrics(null);
      return;
    }

    let cancelled = false;
    measureText(value, fontKey)
      .then((result) => {
        if (!cancelled) {
          setMetrics(result);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setMetrics(null);
          setError(err instanceof Error ? err.message : 'Could not measure that text.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [fontKey, value]);

  const preview = useMemo(() => {
    if (!value || !metrics) return null;
    try {
      return renderTextPreview(value, fontKey, color, metrics);
    } catch {
      return null;
    }
  }, [color, fontKey, metrics, value]);

  const handleSubmit = () => {
    if (!value || !metrics || !preview) {
      setError(mode === 'date' ? 'Pick a valid date.' : 'Enter some text first.');
      return;
    }

    onCreate({
      id: makeId('txt'),
      kind: mode,
      label: value,
      text: value,
      font: fontKey,
      color,
      descentPerSize: metrics.descentPerSize,
      heightPerSize: metrics.heightPerSize,
      dataUrl: preview.dataUrl,
      widthPx: preview.widthPx,
      heightPx: preview.heightPx,
    });
  };

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Add a date or text"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="modal__head">
          <h2>Add date or text</h2>
          <button type="button" className="btn btn--icon" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <nav className="tabs" role="tablist">
          {(['date', 'text'] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mode === key}
              className={`tabs__tab ${mode === key ? 'is-active' : ''}`}
              onClick={() => {
                setMode(key);
                setError(null);
              }}
            >
              {key === 'date' ? 'Date' : 'Custom text'}
            </button>
          ))}
        </nav>

        <div className="modal__body">
          {mode === 'date' ? (
            <div className="field-row">
              <label className="field">
                <span>Date</span>
                <input
                  className="input"
                  type="date"
                  value={isoDate}
                  onChange={(event) => setIsoDate(event.target.value)}
                />
              </label>
              <label className="field">
                <span>Format</span>
                <select
                  value={dateFormat}
                  onChange={(event) => setDateFormat(event.target.value as DateFormatKey)}
                >
                  {DATE_FORMATS.map((format) => (
                    <option key={format.key} value={format.key}>
                      {format.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setIsoDate(toIsoDate(todayParts()))}
              >
                Today
              </button>
            </div>
          ) : (
            <input
              className="input input--lg"
              value={freeText}
              onChange={(event) => setFreeText(event.target.value)}
              placeholder="Name, place, reference number…"
              maxLength={120}
              autoFocus
            />
          )}

          <div className="field-row">
            <label className="field">
              <span>Font</span>
              <select
                value={fontKey}
                onChange={(event) => setFontKey(event.target.value as TextFontKey)}
              >
                {TEXT_FONTS.map((font) => (
                  <option key={font.key} value={font.key}>
                    {font.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="field">
              <span>Ink</span>
              <div className="swatches">
                {INK_COLORS.map((ink) => (
                  <button
                    key={ink.value}
                    type="button"
                    className={`swatch ${color === ink.value ? 'is-active' : ''}`}
                    style={{ background: ink.value }}
                    onClick={() => setColor(ink.value)}
                    aria-label={ink.label}
                    aria-pressed={color === ink.value}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="text-preview">
            {preview ? (
              <img src={preview.dataUrl} alt={`Preview: ${value}`} />
            ) : (
              <span className="muted">Preview</span>
            )}
          </div>

          <p className="muted">
            Added as real text, so it stays sharp when zoomed or printed and can be
            selected and searched in the signed PDF.
          </p>

          {error && <p className="error" role="alert">{error}</p>}
        </div>

        <footer className="modal__foot">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={handleSubmit}
            disabled={!preview}
          >
            Add {mode === 'date' ? 'date' : 'text'}
          </button>
        </footer>
      </div>
    </div>
  );
}
