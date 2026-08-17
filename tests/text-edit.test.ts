import { describe, expect, it } from 'bun:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { findText, replaceText } from '../src/client/lib/pdf/text-edit.ts';
import { scanShowTextOps, serializeString } from '../src/client/lib/pdf/tokenizer.ts';
import { parseToUnicodeCMap } from '../src/client/lib/pdf/encoding.ts';

async function makePdf(lines: readonly string[], font = StandardFonts.Helvetica): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const embedded = await doc.embedFont(font);
  lines.forEach((line, i) => {
    page.drawText(line, { x: 50, y: 700 - i * 30, size: 14, font: embedded });
  });
  return doc.save();
}

/** Extract all visible text via a second, independent decode path. */
async function extractText(bytes: Uint8Array): Promise<string> {
  const { matches } = await findText(bytes, { search: '', replacement: '' });
  expect(matches).toHaveLength(0); // empty search finds nothing
  // Re-read through pdf.js-free path: decode every run.
  const doc = await PDFDocument.load(bytes.slice(), { ignoreEncryption: true });
  const { readPageStreams } = await import('../src/client/lib/pdf/streams.ts');
  const { lookupFontDict, readFontEncoding } = await import('../src/client/lib/pdf/encoding.ts');

  let out = '';
  for (const page of doc.getPages()) {
    const resources = page.node.Resources();
    for (const stream of readPageStreams(page)) {
      for (const op of scanShowTextOps(stream.text)) {
        if (!op.fontKey) continue;
        const dict = lookupFontDict(doc.context, resources as never, op.fontKey);
        if (!dict) continue;
        const encoding = readFontEncoding(doc.context, dict);
        for (const token of op.strings) out += `${encoding.decode(token.bytes)}\n`;
      }
    }
  }
  return out;
}

describe('tokenizer', () => {
  it('finds a simple Tj operation', () => {
    const ops = scanShowTextOps('BT /F1 12 Tf (Hello) Tj ET');
    expect(ops).toHaveLength(1);
    expect(ops[0]!.fontKey).toBe('F1');
    expect(ops[0]!.fontSize).toBe(12);
    expect(ops[0]!.strings[0]!.bytes).toBe('Hello');
  });

  it('reads hex strings', () => {
    const ops = scanShowTextOps('BT /F1 10 Tf <48656c6c6f> Tj ET');
    expect(ops[0]!.strings[0]!.bytes).toBe('Hello');
    expect(ops[0]!.strings[0]!.hex).toBe(true);
  });

  it('collects every string in a TJ array', () => {
    const ops = scanShowTextOps('BT /F1 10 Tf [(Hel) -20 (lo) 5 (!)] TJ ET');
    expect(ops).toHaveLength(1);
    expect(ops[0]!.operator).toBe('TJ');
    expect(ops[0]!.strings.map((s) => s.bytes)).toEqual(['Hel', 'lo', '!']);
  });

  it('handles escapes and nested parentheses', () => {
    const ops = scanShowTextOps(String.raw`BT /F1 10 Tf (a\(b\)c \\ d \101 (nested)) Tj ET`);
    expect(ops[0]!.strings[0]!.bytes).toBe('a(b)c \\ d A (nested)');
  });

  it('does not treat a dictionary as a hex string', () => {
    const ops = scanShowTextOps('<</Type /Foo>> BDC BT /F1 10 Tf (ok) Tj ET');
    expect(ops).toHaveLength(1);
    expect(ops[0]!.strings[0]!.bytes).toBe('ok');
  });

  it('tracks the font across q/Q graphics state', () => {
    const ops = scanShowTextOps('/F1 10 Tf q /F2 20 Tf (inner) Tj Q (outer) Tj');
    expect(ops[0]!.fontKey).toBe('F2');
    expect(ops[0]!.fontSize).toBe(20);
    expect(ops[1]!.fontKey).toBe('F1');
    expect(ops[1]!.fontSize).toBe(10);
  });

  it('skips inline image data', () => {
    const ops = scanShowTextOps('BT /F1 10 Tf BI /W 2 ID (this is binary) not syntax EI (real) Tj ET');
    expect(ops).toHaveLength(1);
    expect(ops[0]!.strings[0]!.bytes).toBe('real');
  });

  it('records byte offsets that map back to the source', () => {
    const source = 'BT /F1 12 Tf (Hello) Tj ET';
    const token = scanShowTextOps(source)[0]!.strings[0]!;
    expect(source.slice(token.start, token.end)).toBe('(Hello)');
  });
});

describe('serializeString', () => {
  it('round-trips through the tokenizer', () => {
    for (const value of ['plain', 'with (parens)', 'back\\slash', 'héllo']) {
      const source = `BT /F1 10 Tf ${serializeString(value, false)} Tj ET`;
      expect(scanShowTextOps(source)[0]!.strings[0]!.bytes).toBe(value);
    }
  });

  it('emits hex when asked', () => {
    expect(serializeString('Hi', true)).toBe('<4869>');
  });
});

describe('parseToUnicodeCMap', () => {
  it('reads bfchar entries', () => {
    const map = parseToUnicodeCMap('beginbfchar <0003> <0020> <0024> <0041> endbfchar');
    expect(map.get(0x03)).toBe(' ');
    expect(map.get(0x24)).toBe('A');
  });

  it('reads bfrange with a destination base', () => {
    const map = parseToUnicodeCMap('beginbfrange <0024> <0026> <0041> endbfrange');
    expect(map.get(0x24)).toBe('A');
    expect(map.get(0x25)).toBe('B');
    expect(map.get(0x26)).toBe('C');
  });

  it('reads bfrange with an explicit array', () => {
    const map = parseToUnicodeCMap('beginbfrange <0001> <0003> [<0058> <0059> <005A>] endbfrange');
    expect(map.get(0x01)).toBe('X');
    expect(map.get(0x03)).toBe('Z');
  });
});

describe('findText', () => {
  it('locates a word and reports its font', async () => {
    const pdf = await makePdf(['Republic of India']);
    const { matches } = await findText(pdf, { search: 'India', replacement: 'Bharat' });

    expect(matches).toHaveLength(1);
    expect(matches[0]!.text).toBe('India');
    expect(matches[0]!.pageIndex).toBe(0);
    expect(matches[0]!.fontName).toBe('Helvetica');
    expect(matches[0]!.fontSize).toBe(14);
    expect(matches[0]!.replaceable).toBe(true);
  });

  it('is case insensitive by default and exact on request', async () => {
    const pdf = await makePdf(['India and india']);

    const loose = await findText(pdf, { search: 'india', replacement: 'X' });
    expect(loose.matches).toHaveLength(2);

    const strict = await findText(pdf, { search: 'india', replacement: 'X', caseSensitive: true });
    expect(strict.matches).toHaveLength(1);
  });

  it('finds every occurrence across pages', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 3; i += 1) {
      doc.addPage([612, 792]).drawText('draft copy', { x: 50, y: 700, size: 12, font });
    }
    const { matches } = await findText(await doc.save(), { search: 'draft', replacement: 'final' });

    expect(matches).toHaveLength(3);
    expect(matches.map((m) => m.pageIndex)).toEqual([0, 1, 2]);
  });

  it('returns nothing for an absent word', async () => {
    const pdf = await makePdf(['Republic of India']);
    const { matches } = await findText(pdf, { search: 'Canada', replacement: 'X' });
    expect(matches).toHaveLength(0);
  });

  it('includes surrounding context for disambiguation', async () => {
    const pdf = await makePdf(['The party of the first part agrees']);
    const { matches } = await findText(pdf, { search: 'party', replacement: 'entity' });
    expect(matches[0]!.context).toContain('first part');
  });
});

describe('replaceText', () => {
  it('replaces the word and removes the original text entirely', async () => {
    const pdf = await makePdf(['Republic of India']);
    const result = await replaceText(pdf, { search: 'India', replacement: 'Bharat' });

    expect(result.replaced).toBe(1);
    const text = await extractText(result.bytes);
    expect(text).toContain('Republic of Bharat');
    // The point of editing the stream rather than covering it up:
    expect(text).not.toContain('India');
  });

  it('produces a PDF that still loads and keeps its pages', async () => {
    const pdf = await makePdf(['alpha', 'beta', 'gamma']);
    const result = await replaceText(pdf, { search: 'beta', replacement: 'delta' });

    const reloaded = await PDFDocument.load(result.bytes);
    expect(reloaded.getPageCount()).toBe(1);
    expect(new TextDecoder().decode(result.bytes.slice(0, 5))).toBe('%PDF-');
  });

  it('replaces several matches inside one text run', async () => {
    const pdf = await makePdf(['India, India and India again']);
    const result = await replaceText(pdf, { search: 'India', replacement: 'Bharat' });

    expect(result.replaced).toBe(3);
    const text = await extractText(result.bytes);
    expect(text).not.toContain('India');
    expect(text.match(/Bharat/g)).toHaveLength(3);
  });

  it('handles a replacement longer and shorter than the original', async () => {
    const pdf = await makePdf(['cat']);

    const longer = await replaceText(pdf, { search: 'cat', replacement: 'elephant' });
    expect(await extractText(longer.bytes)).toContain('elephant');

    const shorter = await replaceText(pdf, { search: 'cat', replacement: 'ox' });
    expect(await extractText(shorter.bytes)).toContain('ox');
  });

  it('replaces only the selected occurrences', async () => {
    const pdf = await makePdf(['draft one', 'draft two']);
    const { matches } = await findText(pdf, { search: 'draft', replacement: 'final' });
    expect(matches).toHaveLength(2);

    const result = await replaceText(pdf, { search: 'draft', replacement: 'final' }, [matches[0]!.id]);
    expect(result.replaced).toBe(1);

    const text = await extractText(result.bytes);
    expect(text).toContain('final one');
    expect(text).toContain('draft two');
  });

  it('leaves the document untouched when nothing matches', async () => {
    const pdf = await makePdf(['Republic of India']);
    const result = await replaceText(pdf, { search: 'Canada', replacement: 'X' });

    expect(result.replaced).toBe(0);
    expect(await extractText(result.bytes)).toContain('India');
  });

  it('does not mutate the caller\'s bytes', async () => {
    const pdf = await makePdf(['Republic of India']);
    const before = Uint8Array.from(pdf);
    await replaceText(pdf, { search: 'India', replacement: 'Bharat' });
    expect(Array.from(pdf)).toEqual(Array.from(before));
  });

  it('preserves other text on the page', async () => {
    const pdf = await makePdf(['keep this', 'change me', 'and keep this']);
    const result = await replaceText(pdf, { search: 'change me', replacement: 'changed' });

    const text = await extractText(result.bytes);
    expect(text).toContain('keep this');
    expect(text).toContain('and keep this');
    expect(text).toContain('changed');
  });

  it('works with each standard font family', async () => {
    for (const font of [StandardFonts.Helvetica, StandardFonts.TimesRoman, StandardFonts.Courier]) {
      const pdf = await makePdf(['secret word here'], font);
      const result = await replaceText(pdf, { search: 'secret', replacement: 'public' });
      expect(result.replaced).toBe(1);
      expect(await extractText(result.bytes)).toContain('public word here');
    }
  });
});
