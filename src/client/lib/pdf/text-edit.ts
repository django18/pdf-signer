import { PDFDocument, PDFName, PDFDict } from 'pdf-lib';
import { readPageStreams, writePageStream } from './streams.ts';
import { scanShowTextOps, serializeString, type StringToken } from './tokenizer.ts';
import { fontDisplayName, lookupFontDict, readFontEncoding, type FontEncoding } from './encoding.ts';

/**
 * Find and replace text inside a PDF, in the content stream itself.
 *
 * This is a genuine edit, not a patch drawn on top: the original bytes are
 * replaced, so the old word is gone from the file and cannot be recovered by
 * copy-paste or text extraction. It also means the replacement inherits the
 * original font, size, colour and position exactly, because it *is* the same
 * text run.
 *
 * The hard limit is glyph availability. Producers embed font subsets holding
 * only the characters a document already uses, so a replacement needing a
 * character that never appears in that font cannot be drawn with it. Rather
 * than silently substituting a different font, those matches are reported as
 * unavailable with the exact characters that are missing.
 */

export interface TextMatch {
  readonly id: string;
  readonly pageIndex: number;
  /** The matched text, exactly as it appears. */
  readonly text: string;
  /** Surrounding text from the same run, for disambiguating matches. */
  readonly context: string;
  readonly fontName: string;
  readonly fontSize: number | null;
  /** Characters the font cannot encode; empty when the replacement is safe. */
  readonly missingChars: readonly string[];
  readonly replaceable: boolean;
}

export interface FindOptions {
  readonly search: string;
  readonly replacement: string;
  readonly caseSensitive?: boolean;
}

interface Occurrence {
  readonly match: TextMatch;
  readonly pageIndex: number;
  readonly streamIndex: number;
  readonly token: StringToken;
  /** Offset of the match within the decoded token text. */
  readonly charOffset: number;
  readonly encoding: FontEncoding;
}

function indexesOf(haystack: string, needle: string, caseSensitive: boolean): number[] {
  if (needle.length === 0) return [];
  const source = caseSensitive ? haystack : haystack.toLowerCase();
  const target = caseSensitive ? needle : needle.toLowerCase();

  const hits: number[] = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf(target, from);
    if (at === -1) break;
    hits.push(at);
    from = at + target.length;
  }
  return hits;
}

function contextAround(text: string, offset: number, length: number): string {
  const start = Math.max(0, offset - 24);
  const end = Math.min(text.length, offset + length + 24);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

/**
 * Locate every occurrence of `search`, reporting for each whether the original
 * font can render `replacement`.
 *
 * A match must lie inside a single shown string. Text split across separate
 * show operations — which happens when a producer kerns mid-word — is not
 * matched, because rewriting across runs would move everything after it.
 */
export async function findText(
  pdfBytes: Uint8Array,
  options: FindOptions,
): Promise<{ matches: TextMatch[]; occurrences: Occurrence[] }> {
  const doc = await PDFDocument.load(pdfBytes.slice(), { ignoreEncryption: true });
  const context = doc.context;
  const caseSensitive = options.caseSensitive ?? false;

  const matches: TextMatch[] = [];
  const occurrences: Occurrence[] = [];
  let counter = 0;

  doc.getPages().forEach((page, pageIndex) => {
    const resources = page.node.Resources();
    const streams = readPageStreams(page);
    const encodingCache = new Map<string, { encoding: FontEncoding; name: string }>();

    streams.forEach((stream, streamIndex) => {
      for (const op of scanShowTextOps(stream.text)) {
        if (!op.fontKey) continue;

        let resolved = encodingCache.get(op.fontKey);
        if (!resolved) {
          const fontDict = lookupFontDict(context, resources as PDFDict | undefined, op.fontKey);
          if (!fontDict) continue;
          resolved = {
            encoding: readFontEncoding(context, fontDict),
            name: fontDisplayName(fontDict),
          };
          encodingCache.set(op.fontKey, resolved);
        }

        for (const token of op.strings) {
          const decoded = resolved.encoding.decode(token.bytes);
          for (const offset of indexesOf(decoded, options.search, caseSensitive)) {
            const missingChars = resolved.encoding.missing(options.replacement);
            const match: TextMatch = {
              id: `m${counter += 1}`,
              pageIndex,
              text: decoded.slice(offset, offset + options.search.length),
              context: contextAround(decoded, offset, options.search.length),
              fontName: resolved.name,
              fontSize: op.fontSize,
              missingChars,
              replaceable: missingChars.length === 0,
            };
            matches.push(match);
            occurrences.push({
              match,
              pageIndex,
              streamIndex,
              token,
              charOffset: offset,
              encoding: resolved.encoding,
            });
          }
        }
      }
    });
  });

  return { matches, occurrences };
}

export interface ReplaceResult {
  readonly bytes: Uint8Array;
  readonly replaced: number;
  readonly skipped: readonly TextMatch[];
}

/**
 * Apply replacements and return the edited PDF.
 *
 * Edits are applied per stream from the last byte backwards, so that earlier
 * offsets stay valid while the stream is rewritten.
 */
export async function replaceText(
  pdfBytes: Uint8Array,
  options: FindOptions,
  selectedIds?: readonly string[],
): Promise<ReplaceResult> {
  const { occurrences } = await findText(pdfBytes, options);
  const wanted = selectedIds ? new Set(selectedIds) : null;

  const applicable = occurrences.filter(
    (o) => o.match.replaceable && (!wanted || wanted.has(o.match.id)),
  );
  const skipped = occurrences
    .filter((o) => !o.match.replaceable && (!wanted || wanted.has(o.match.id)))
    .map((o) => o.match);

  if (applicable.length === 0) {
    return { bytes: pdfBytes.slice(), replaced: 0, skipped };
  }

  const doc = await PDFDocument.load(pdfBytes.slice(), { ignoreEncryption: true });
  const pages = doc.getPages();

  // Group by page and stream so each stream is rewritten exactly once.
  const byStream = new Map<string, Occurrence[]>();
  for (const occurrence of applicable) {
    const key = `${occurrence.pageIndex}:${occurrence.streamIndex}`;
    const list = byStream.get(key) ?? [];
    list.push(occurrence);
    byStream.set(key, list);
  }

  let replaced = 0;

  for (const [key, group] of byStream) {
    const [pageIndex, streamIndex] = key.split(':').map(Number) as [number, number];
    const page = pages[pageIndex];
    if (!page) continue;

    const streams = readPageStreams(page);
    const target = streams[streamIndex];
    if (!target) continue;

    // One string token can hold several matches ("India ... India"), so all of
    // its matches must be applied to the same decoded text before re-encoding.
    const byToken = new Map<number, Occurrence[]>();
    for (const occurrence of group) {
      const list = byToken.get(occurrence.token.start) ?? [];
      list.push(occurrence);
      byToken.set(occurrence.token.start, list);
    }

    const edits: { start: number; end: number; text: string; count: number }[] = [];

    for (const tokenOccurrences of byToken.values()) {
      const first = tokenOccurrences[0]!;
      const { token, encoding } = first;

      let decoded = encoding.decode(token.bytes);
      // Apply right to left so earlier offsets remain valid.
      const ordered = [...tokenOccurrences].sort((a, b) => b.charOffset - a.charOffset);
      for (const occurrence of ordered) {
        decoded =
          decoded.slice(0, occurrence.charOffset) +
          options.replacement +
          decoded.slice(occurrence.charOffset + options.search.length);
      }

      const encoded = encoding.encode(decoded);
      if (encoded === null) continue;

      edits.push({
        start: token.start,
        end: token.end,
        text: serializeString(encoded, token.hex || encoding.codeWidth === 2),
        count: tokenOccurrences.length,
      });
    }

    let text = target.text;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
      replaced += edit.count;
    }

    writePageStream(doc.context, target, text);
  }

  return { bytes: await doc.save(), replaced, skipped };
}

export { PDFName };
