import { useCallback, useState } from 'react';
import { findText, type TextMatch } from '../lib/pdf/text-edit.ts';

interface FindReplaceProps {
  readonly pdfBytes: Uint8Array;
  readonly busy: boolean;
  readonly canUndo: boolean;
  readonly onReplace: (
    search: string,
    replacement: string,
    caseSensitive: boolean,
    ids: readonly string[],
  ) => Promise<void>;
  readonly onUndo: () => void;
  readonly onJumpToPage: (pageIndex: number) => void;
}

export function FindReplace({
  pdfBytes,
  busy,
  canUndo,
  onReplace,
  onUndo,
  onJumpToPage,
}: FindReplaceProps) {
  const [search, setSearch] = useState('');
  const [replacement, setReplacement] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matches, setMatches] = useState<readonly TextMatch[] | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);

  const runSearch = useCallback(async () => {
    if (!search) return;
    setSearching(true);
    setError(null);
    try {
      const { matches: found } = await findText(pdfBytes, { search, replacement, caseSensitive });
      setMatches(found);
      setSelected(new Set(found.filter((m) => m.replaceable).map((m) => m.id)));
    } catch (err) {
      setMatches(null);
      setError(err instanceof Error ? err.message : 'That document could not be searched.');
    } finally {
      setSearching(false);
    }
  }, [caseSensitive, pdfBytes, replacement, search]);

  const toggle = (id: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const replaceable = (matches ?? []).filter((m) => m.replaceable);
  const blocked = (matches ?? []).filter((m) => !m.replaceable);
  const chosen = replaceable.filter((m) => selected.has(m.id));

  const missingSummary = [...new Set(blocked.flatMap((m) => m.missingChars))].join(' ');

  return (
    <div className="sidebar__section">
      <div className="sidebar__head">
        <h2>Find &amp; replace</h2>
        {canUndo && (
          <button type="button" className="btn btn--sm" onClick={onUndo} disabled={busy}>
            Undo
          </button>
        )}
      </div>

      <div className="stack">
        <input
          className="input"
          value={search}
          placeholder="Find text"
          onChange={(event) => {
            setSearch(event.target.value);
            setMatches(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void runSearch();
          }}
        />
        <input
          className="input"
          value={replacement}
          placeholder="Replace with"
          onChange={(event) => {
            setReplacement(event.target.value);
            setMatches(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void runSearch();
          }}
        />

        <label className="field field--inline">
          <input
            type="checkbox"
            checked={caseSensitive}
            onChange={(event) => {
              setCaseSensitive(event.target.checked);
              setMatches(null);
            }}
          />
          <span>Match case</span>
        </label>

        <button
          type="button"
          className="btn"
          onClick={() => void runSearch()}
          disabled={!search || searching || busy}
        >
          {searching ? 'Searching…' : 'Find'}
        </button>
      </div>

      {matches !== null && matches.length === 0 && (
        <p className="muted">No matches for “{search}”.</p>
      )}

      {matches !== null && matches.length > 0 && (
        <>
          <p className="muted">
            {matches.length} match{matches.length === 1 ? '' : 'es'}
            {blocked.length > 0 && ` · ${blocked.length} unavailable`}
          </p>

          <ul className="match-list">
            {matches.map((match) => (
              <li key={match.id} className={match.replaceable ? '' : 'is-blocked'}>
                <label className="match">
                  <input
                    type="checkbox"
                    checked={selected.has(match.id)}
                    disabled={!match.replaceable}
                    onChange={() => toggle(match.id)}
                  />
                  <span className="match__body">
                    <span className="match__context">{match.context}</span>
                    <button
                      type="button"
                      className="link"
                      onClick={() => onJumpToPage(match.pageIndex)}
                    >
                      Page {match.pageIndex + 1}
                    </button>
                    <span className="muted"> · {match.fontName}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>

          {blocked.length > 0 && (
            <p className="hint hint--warn">
              {blocked.length} match{blocked.length === 1 ? '' : 'es'} can’t be changed: this
              document’s copy of <strong>{blocked[0]!.fontName}</strong> has no glyph for{' '}
              <strong>{missingSummary}</strong>. Fonts are embedded as subsets containing only the
              characters the document already uses. Try wording that reuses characters already on
              the page.
            </p>
          )}

          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void onReplace(search, replacement, caseSensitive, [...selected])}
            disabled={busy || chosen.length === 0 || replacement === search}
          >
            {busy ? 'Replacing…' : `Replace ${chosen.length}`}
          </button>
        </>
      )}

      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
