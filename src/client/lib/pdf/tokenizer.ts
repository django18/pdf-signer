/**
 * Minimal scanner for PDF content streams.
 *
 * It exists to answer one question: where, byte for byte, does each piece of
 * shown text live, and which font resource was active when it was shown. That
 * is what makes it possible to rewrite a word *in place* rather than paint a
 * patch over it.
 *
 * Only the operators needed for that are understood. Everything else is
 * skipped safely, which matters — content streams contain arbitrary binary
 * inline image data that must not be mistaken for syntax.
 */

export interface StringToken {
  /** Index of the opening `(` or `<`. */
  readonly start: number;
  /** Index just past the closing `)` or `>`. */
  readonly end: number;
  readonly hex: boolean;
  /** Raw bytes of the string, one JS char per byte. */
  readonly bytes: string;
}

export type ShowOperator = 'Tj' | 'TJ' | "'" | '"';

export interface ShowTextOp {
  readonly operator: ShowOperator;
  /** Font resource name from the active `Tf`, without the leading slash. */
  readonly fontKey: string | null;
  readonly fontSize: number | null;
  /** String literals shown, in order. A `TJ` array can contribute several. */
  readonly strings: readonly StringToken[];
}

const WHITESPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIMITERS = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%']);

function isWhitespace(code: number): boolean {
  return WHITESPACE.has(code);
}

function isRegular(char: string): boolean {
  return !isWhitespace(char.charCodeAt(0)) && !DELIMITERS.has(char);
}

/** Parse a `(...)` literal string, honouring escapes and nested parentheses. */
function readLiteralString(text: string, start: number): StringToken {
  let depth = 0;
  let out = '';
  let i = start;

  for (; i < text.length; i += 1) {
    const char = text[i]!;

    if (char === '\\') {
      const next = text[i + 1];
      if (next === undefined) break;

      // Octal escape: up to three digits.
      if (next >= '0' && next <= '7') {
        let digits = '';
        let j = i + 1;
        while (j < text.length && digits.length < 3 && text[j]! >= '0' && text[j]! <= '7') {
          digits += text[j]!;
          j += 1;
        }
        out += String.fromCharCode(Number.parseInt(digits, 8) & 0xff);
        i = j - 1;
        continue;
      }

      // Backslash before a newline is a line continuation and emits nothing.
      if (next === '\n') { i += 1; continue; }
      if (next === '\r') { i += text[i + 2] === '\n' ? 2 : 1; continue; }

      const simple: Record<string, string> = {
        n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\',
      };
      out += simple[next] ?? next;
      i += 1;
      continue;
    }

    if (char === '(') {
      depth += 1;
      if (depth > 1) out += char;
      continue;
    }

    if (char === ')') {
      depth -= 1;
      if (depth === 0) return { start, end: i + 1, hex: false, bytes: out };
      out += char;
      continue;
    }

    if (depth > 0) out += char;
  }

  return { start, end: i, hex: false, bytes: out };
}

/** Parse a `<...>` hex string. An odd final digit is padded with `0`. */
function readHexString(text: string, start: number): StringToken {
  let digits = '';
  let i = start + 1;

  for (; i < text.length; i += 1) {
    const char = text[i]!;
    if (char === '>') { i += 1; break; }
    if (/[0-9A-Fa-f]/.test(char)) digits += char;
  }

  if (digits.length % 2 === 1) digits += '0';
  let bytes = '';
  for (let d = 0; d < digits.length; d += 2) {
    bytes += String.fromCharCode(Number.parseInt(digits.slice(d, d + 2), 16));
  }

  return { start, end: i, hex: true, bytes };
}

/** Skip an inline image (`BI ... ID <binary> EI`) without parsing its data. */
function skipInlineImage(text: string, start: number): number {
  const marker = /\bEI\b/g;
  marker.lastIndex = start;
  const found = marker.exec(text);
  return found ? found.index + 2 : text.length;
}

type Operand =
  | { readonly kind: 'string'; readonly token: StringToken }
  | { readonly kind: 'name'; readonly value: string }
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'other' };

/**
 * Scan a content stream and return every text-showing operation, each tagged
 * with the font that was in effect and the exact byte range of its strings.
 */
export function scanShowTextOps(content: string): ShowTextOp[] {
  const ops: ShowTextOp[] = [];

  let operands: Operand[] = [];
  let arrayStrings: StringToken[] | null = null;
  let currentFont: string | null = null;
  let currentSize: number | null = null;
  const graphicsStack: { font: string | null; size: number | null }[] = [];

  let i = 0;
  while (i < content.length) {
    const char = content[i]!;

    if (isWhitespace(char.charCodeAt(0))) { i += 1; continue; }

    if (char === '%') {
      while (i < content.length && content[i] !== '\n' && content[i] !== '\r') i += 1;
      continue;
    }

    if (char === '(') {
      const token = readLiteralString(content, i);
      if (arrayStrings) arrayStrings.push(token);
      else operands.push({ kind: 'string', token });
      i = token.end;
      continue;
    }

    if (char === '<') {
      if (content[i + 1] === '<') {
        // Dictionary open — treat as an opaque operand.
        operands.push({ kind: 'other' });
        i += 2;
        continue;
      }
      const token = readHexString(content, i);
      if (arrayStrings) arrayStrings.push(token);
      else operands.push({ kind: 'string', token });
      i = token.end;
      continue;
    }

    if (char === '>') { i += content[i + 1] === '>' ? 2 : 1; continue; }

    if (char === '[') { arrayStrings = []; i += 1; continue; }

    if (char === ']') {
      operands.push({ kind: 'other' });
      // Keep the collected strings available for the operator that follows.
      i += 1;
      continue;
    }

    if (char === '/') {
      let j = i + 1;
      while (j < content.length && isRegular(content[j]!)) j += 1;
      operands.push({ kind: 'name', value: content.slice(i + 1, j) });
      i = j;
      continue;
    }

    if (char === '{' || char === '}') { i += 1; continue; }

    // Number or operator.
    let j = i;
    while (j < content.length && isRegular(content[j]!)) j += 1;
    const word = content.slice(i, j);
    i = j === i ? i + 1 : j;

    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
      operands.push({ kind: 'number', value: Number(word) });
      continue;
    }

    switch (word) {
      case 'Tf': {
        const name = [...operands].reverse().find((o) => o.kind === 'name');
        const size = [...operands].reverse().find((o) => o.kind === 'number');
        if (name?.kind === 'name') currentFont = name.value;
        if (size?.kind === 'number') currentSize = size.value;
        break;
      }
      case 'q':
        graphicsStack.push({ font: currentFont, size: currentSize });
        break;
      case 'Q': {
        const restored = graphicsStack.pop();
        if (restored) { currentFont = restored.font; currentSize = restored.size; }
        break;
      }
      case 'BI':
        i = skipInlineImage(content, i);
        break;
      case 'Tj':
      case "'":
      case '"': {
        const last = [...operands].reverse().find((o) => o.kind === 'string');
        if (last?.kind === 'string') {
          ops.push({ operator: word, fontKey: currentFont, fontSize: currentSize, strings: [last.token] });
        }
        break;
      }
      case 'TJ': {
        if (arrayStrings && arrayStrings.length > 0) {
          ops.push({ operator: 'TJ', fontKey: currentFont, fontSize: currentSize, strings: arrayStrings });
        }
        break;
      }
      default:
        break;
    }

    if (word === 'TJ' || word === 'Tj' || word === "'" || word === '"') arrayStrings = null;
    operands = [];
  }

  return ops;
}

/**
 * Re-encode a string token's bytes back into content-stream syntax.
 * Hex is used for hex sources and for anything with bytes that would need
 * escaping, which keeps output unambiguous.
 */
export function serializeString(bytes: string, preferHex: boolean): string {
  const needsHex = preferHex || /[^\x20-\x7e]/.test(bytes);

  if (needsHex) {
    let hex = '';
    for (let i = 0; i < bytes.length; i += 1) {
      hex += (bytes.charCodeAt(i) & 0xff).toString(16).padStart(2, '0');
    }
    return `<${hex}>`;
  }

  return `(${bytes.replace(/[\\()]/g, (m) => `\\${m}`)})`;
}
