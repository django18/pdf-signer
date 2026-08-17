import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  decodePDFRawStream,
  type PDFContext,
  type PDFPage,
} from 'pdf-lib';

/**
 * Read and write a page's content streams.
 *
 * A page's /Contents is either a single stream or an array of streams that the
 * viewer concatenates. Both shapes appear in the wild, and a text run can even
 * straddle the boundary between two of them, so editing has to work per stream
 * and know exactly which one it touched.
 */

export interface PageStream {
  readonly ref: PDFRef;
  readonly stream: PDFRawStream;
  /** Inflated stream body as a latin1 string: one JS char per byte. */
  readonly text: string;
}

/** Decode stream bytes, transparently handling Flate and friends. */
function inflate(stream: PDFRawStream): Uint8Array {
  try {
    return decodePDFRawStream(stream).decode();
  } catch {
    // Already uncompressed, or a filter pdf-lib cannot handle.
    return stream.contents;
  }
}

export function readPageStreams(page: PDFPage): PageStream[] {
  const context = page.doc.context;
  const contents = page.node.Contents();
  if (!contents) return [];

  const refs: PDFRef[] = [];
  if (contents instanceof PDFArray) {
    for (const item of contents.asArray()) {
      if (item instanceof PDFRef) refs.push(item);
    }
  } else if (contents instanceof PDFRef) {
    refs.push(contents);
  }

  const streams: PageStream[] = [];
  for (const ref of refs) {
    const resolved = context.lookup(ref);
    if (!(resolved instanceof PDFRawStream)) continue;
    streams.push({ ref, stream: resolved, text: new TextDecoder('latin1').decode(inflate(resolved)) });
  }
  return streams;
}

function latin1Bytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

/**
 * Replace a content stream's body.
 *
 * The replacement is stored uncompressed: /Filter is dropped and /Length reset,
 * because leaving a stale Flate filter on plain bytes produces a file that
 * every reader rejects.
 */
export function writePageStream(context: PDFContext, target: PageStream, text: string): void {
  const bytes = latin1Bytes(text);

  const dict = target.stream.dict.clone(context) as PDFDict;
  dict.delete(PDFName.of('Filter'));
  dict.delete(PDFName.of('DecodeParms'));
  dict.set(PDFName.of('Length'), PDFNumber.of(bytes.length));

  context.assign(target.ref, PDFRawStream.of(dict, bytes));
}
