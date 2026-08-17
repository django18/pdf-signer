import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFString, PDFHexString, decodePDFRawStream, type PDFContext } from 'pdf-lib';

/**
 * Maps between the bytes stored in a content stream and the text a reader
 * sees, for one font.
 *
 * This is what decides whether a replacement can keep the original font. A
 * PDF font can only draw glyphs it actually carries, and producers routinely
 * embed *subsets* containing only the characters the document already uses. If
 * the replacement needs a character the subset never had, no amount of clever
 * writing will render it — the honest answer is to say so.
 */

export interface FontEncoding {
  /** Bytes per character code: 1 for simple fonts, 2 for Identity-H. */
  readonly codeWidth: 1 | 2;
  /** True when the font is a composite (Type0) font. */
  readonly composite: boolean;
  decode(bytes: string): string;
  /** Encode text, or return null if any character is unavailable. */
  encode(text: string): string | null;
  /** Characters that could not be encoded. Empty when `encode` succeeds. */
  missing(text: string): string[];
}

/** cp1252 differences from Latin-1, in the 0x80–0x9F range. */
const WIN_ANSI_HIGH: Readonly<Record<number, number>> = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026,
  0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160,
  0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019,
  0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153,
  0x9e: 0x017e, 0x9f: 0x0178,
};

/** Glyph names that appear in /Differences often enough to matter. */
const GLYPH_NAMES: Readonly<Record<string, number>> = {
  space: 32, exclam: 33, quotedbl: 34, numbersign: 35, dollar: 36, percent: 37,
  ampersand: 38, quotesingle: 39, parenleft: 40, parenright: 41, asterisk: 42,
  plus: 43, comma: 44, hyphen: 45, period: 46, slash: 47, zero: 48, one: 49,
  two: 50, three: 51, four: 52, five: 53, six: 54, seven: 55, eight: 56,
  nine: 57, colon: 58, semicolon: 59, less: 60, equal: 61, greater: 62,
  question: 63, at: 64, bracketleft: 91, backslash: 92, bracketright: 93,
  asciicircum: 94, underscore: 95, grave: 96, braceleft: 123, bar: 124,
  braceright: 125, asciitilde: 126, quoteleft: 0x2018, quoteright: 0x2019,
  quotedblleft: 0x201c, quotedblright: 0x201d, endash: 0x2013, emdash: 0x2014,
  bullet: 0x2022, fi: 0xfb01, fl: 0xfb02, sterling: 0xa3, euro: 0x20ac,
};

function glyphNameToUnicode(name: string): number | null {
  if (name in GLYPH_NAMES) return GLYPH_NAMES[name]!;
  if (/^[A-Za-z]$/.test(name)) return name.charCodeAt(0);
  // uniXXXX / uXXXX[XX]
  const uni = /^uni([0-9A-Fa-f]{4})$/.exec(name) ?? /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (uni) return Number.parseInt(uni[1]!, 16);
  return null;
}

function buildSimpleBaseMap(encodingName: string | null): Map<number, number> {
  const map = new Map<number, number>();
  for (let code = 32; code < 127; code += 1) map.set(code, code);

  if (encodingName === 'WinAnsiEncoding' || encodingName === null) {
    for (let code = 0xa0; code <= 0xff; code += 1) map.set(code, code);
    for (const [code, unicode] of Object.entries(WIN_ANSI_HIGH)) {
      map.set(Number(code), unicode);
    }
  }

  // StandardEncoding repurposes these two slots.
  if (encodingName === 'StandardEncoding') {
    map.set(0x27, 0x2019);
    map.set(0x60, 0x2018);
  }

  return map;
}

/** Parse the `beginbfchar` / `beginbfrange` sections of a ToUnicode CMap. */
export function parseToUnicodeCMap(cmap: string): Map<number, string> {
  const map = new Map<number, string>();

  const hexToText = (hex: string): string => {
    let out = '';
    for (let i = 0; i + 3 < hex.length + 1; i += 4) {
      const unit = hex.slice(i, i + 4);
      if (unit.length === 4) out += String.fromCharCode(Number.parseInt(unit, 16));
    }
    return out;
  };

  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      map.set(Number.parseInt(pair[1]!, 16), hexToText(pair[2]!));
    }
  }

  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = block[1]!;

    // <lo> <hi> [<a> <b> ...]
    for (const entry of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]/g)) {
      const lo = Number.parseInt(entry[1]!, 16);
      const items = [...entry[3]!.matchAll(/<([0-9A-Fa-f]+)>/g)];
      items.forEach((item, index) => map.set(lo + index, hexToText(item[1]!)));
    }

    // <lo> <hi> <dst>
    for (const entry of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>(?!\s*\[)/g)) {
      const lo = Number.parseInt(entry[1]!, 16);
      const hi = Number.parseInt(entry[2]!, 16);
      const dst = entry[3]!;
      const base = Number.parseInt(dst.slice(-4), 16);
      const prefix = dst.slice(0, -4);
      for (let code = lo; code <= hi && code - lo < 65536; code += 1) {
        map.set(code, hexToText(prefix + (base + (code - lo)).toString(16).padStart(4, '0')));
      }
    }
  }

  return map;
}

function streamToText(stream: PDFRawStream): string {
  let bytes: Uint8Array;
  try {
    bytes = decodePDFRawStream(stream).decode();
  } catch {
    bytes = stream.contents;
  }
  return new TextDecoder('latin1').decode(bytes);
}

function codeToBytes(code: number, width: 1 | 2): string {
  return width === 1
    ? String.fromCharCode(code & 0xff)
    : String.fromCharCode((code >> 8) & 0xff, code & 0xff);
}

function makeEncoding(
  codeToText: Map<number, string>,
  codeWidth: 1 | 2,
  composite: boolean,
): FontEncoding {
  const textToCode = new Map<string, number>();
  for (const [code, text] of codeToText) {
    // Prefer the lowest code for a character; subsets sometimes repeat.
    if (text.length > 0 && !textToCode.has(text)) textToCode.set(text, code);
  }

  const decode = (bytes: string): string => {
    let out = '';
    for (let i = 0; i + codeWidth <= bytes.length; i += codeWidth) {
      const code = codeWidth === 1
        ? bytes.charCodeAt(i)
        : (bytes.charCodeAt(i) << 8) | bytes.charCodeAt(i + 1);
      out += codeToText.get(code) ?? '�';
    }
    return out;
  };

  const missing = (text: string): string[] =>
    [...text].filter((char) => !textToCode.has(char));

  const encode = (text: string): string | null => {
    let out = '';
    for (const char of text) {
      const code = textToCode.get(char);
      if (code === undefined) return null;
      out += codeToBytes(code, codeWidth);
    }
    return out;
  };

  return { codeWidth, composite, decode, encode, missing };
}

/**
 * Build an encoding for one font dictionary.
 *
 * For simple fonts the base encoding plus /Differences is authoritative. For
 * composite fonts, and for any font carrying a ToUnicode CMap, the CMap wins —
 * it is the only thing that tells us what a subset's arbitrary codes mean.
 */
export function readFontEncoding(context: PDFContext, fontDict: PDFDict): FontEncoding {
  const subtype = fontDict.lookup(PDFName.of('Subtype'), PDFName)?.asString();
  const composite = subtype === '/Type0';

  let codeWidth: 1 | 2 = composite ? 2 : 1;
  if (composite) {
    const encoding = fontDict.lookup(PDFName.of('Encoding'));
    const name = encoding instanceof PDFName ? encoding.asString() : '';
    // Identity-H/V are the two-byte identity CMaps; anything else we still
    // treat as two-byte, which is true of every CID encoding in practice.
    codeWidth = name.includes('Identity') || name !== '' ? 2 : 2;
  }

  const toUnicodeRef = fontDict.get(PDFName.of('ToUnicode'));
  const toUnicode = toUnicodeRef ? context.lookup(toUnicodeRef) : undefined;
  if (toUnicode instanceof PDFRawStream) {
    const map = parseToUnicodeCMap(streamToText(toUnicode));
    if (map.size > 0) return makeEncoding(map, codeWidth, composite);
  }

  if (composite) {
    // No ToUnicode on a composite font: codes are opaque, so text cannot be
    // read or written safely. An empty map makes every character "missing",
    // which surfaces as a clear refusal rather than mojibake.
    return makeEncoding(new Map(), codeWidth, composite);
  }

  const encodingEntry = fontDict.lookup(PDFName.of('Encoding'));
  let baseName: string | null = null;
  let differences: PDFArray | undefined;

  if (encodingEntry instanceof PDFName) {
    baseName = encodingEntry.asString().replace(/^\//, '');
  } else if (encodingEntry instanceof PDFDict) {
    const base = encodingEntry.lookup(PDFName.of('BaseEncoding'), PDFName);
    if (base) baseName = base.asString().replace(/^\//, '');
    const diff = encodingEntry.lookup(PDFName.of('Differences'));
    if (diff instanceof PDFArray) differences = diff;
  }

  const codeToText = new Map<number, string>();
  for (const [code, unicode] of buildSimpleBaseMap(baseName)) {
    codeToText.set(code, String.fromCharCode(unicode));
  }

  if (differences) {
    let code = 0;
    for (const item of differences.asArray()) {
      const resolved = context.lookup(item);
      if (resolved instanceof PDFNumber) {
        code = resolved.asNumber();
      } else if (resolved instanceof PDFName) {
        const unicode = glyphNameToUnicode(resolved.asString().replace(/^\//, ''));
        if (unicode !== null) codeToText.set(code, String.fromCharCode(unicode));
        else codeToText.delete(code);
        code += 1;
      }
    }
  }

  return makeEncoding(codeToText, 1, composite);
}

/** Resolve a page's font resource name (e.g. `F1`) to its dictionary. */
export function lookupFontDict(
  _context: PDFContext,
  resources: PDFDict | undefined,
  fontKey: string,
): PDFDict | null {
  if (!resources) return null;
  const fonts = resources.lookup(PDFName.of('Font'));
  if (!(fonts instanceof PDFDict)) return null;
  const entry = fonts.lookup(PDFName.of(fontKey));
  return entry instanceof PDFDict ? entry : null;
}

/** Human-readable font name, for reporting which font a match used. */
export function fontDisplayName(fontDict: PDFDict): string {
  const base = fontDict.lookup(PDFName.of('BaseFont'), PDFName)?.asString() ?? '/Unknown';
  // Subset fonts are prefixed with six capitals and a plus, e.g. ABCDEE+Calibri.
  return base
    .replace(/^\//, '')
    // Subset prefix, e.g. ABCDEE+Calibri.
    .replace(/^[A-Z]{6}\+/, '')
    // Uniquifying suffix some producers append, e.g. ArialMT-250.
    .replace(/-\d+$/, '');
}

export { PDFString, PDFHexString };
