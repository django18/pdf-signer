# PDF Signer

Sign a PDF in the browser. Draw, type or upload a signature, drag it onto any
page, add a date, download the signed file.

**[Use it now → django18.github.io/pdf-signer](https://django18.github.io/pdf-signer/)**

**The PDF never leaves your machine.** There is no upload endpoint. Every
parse, render and write happens in the tab. The hosted page is delivered by
GitHub Pages — but that is the only thing that crosses the network. Your
document is never sent anywhere, including when you use the hosted version.

---

## There is no backend

This is worth being explicit about, because the folder layout suggests
otherwise.

There is no frontend/backend split, no second service and no second port.
`src/server/` is 70 lines whose entire job is to hand out four static files.
The client makes **zero** network calls — no `fetch`, no `XMLHttpRequest`, no
websocket. Every parse, render, and write happens in the tab.

So the server is a convenience, not a dependency, and there are three ways to
run this.

### Option A — the hosted page

<https://django18.github.io/pdf-signer/> — nothing to install. It is the
standalone build below, published by GitHub Pages straight from `main`. Load it
once and it keeps working offline.

### Option B — standalone, no server at all

```bash
bun install
bun run build:standalone
open dist/pdf-signer.html      # or just double-click it
```

One self-contained ~2.3 MB HTML file. App, stylesheet and the pdf.js worker
are all inlined. It runs straight off `file://` with no server, no install and
no network — you can put it on a USB stick, email it to yourself, or archive it
and it will still work in five years.

Where the browser refuses to start a worker from a `file://` page, pdf.js falls
back to rendering on the main thread. The worker source is embedded and
published as `globalThis.pdfjsWorker`, so that fallback never reaches for the
network either. Slower on very large documents; otherwise identical.

### Option C — dev server

Better while working on the code, since it rebuilds on save.

```bash
bun install
bun start          # http://localhost:4321
```

### Requirements

[Bun](https://bun.sh) 1.2 or newer, and only to *build*. The standalone output
needs nothing but a browser.

| Command | What it does |
|---|---|
| `bun start` | Build the client, then serve on `:4321` (override with `PORT`) |
| `bun dev` | Rebuild the client on save and restart the server on save |
| `bun run build` | Build `public/dist/app.js` only |
| `bun run build:standalone` | Build the single-file `dist/pdf-signer.html` |
| `bun test` | Run the test suite |
| `bun run test:coverage` | Tests with a coverage table |
| `bun run typecheck` | `tsc --noEmit` |
| `bun run fixture <out.pdf>` | Generate a test PDF with 0/90/180/270° pages |
| `bun run verify <pdf> [text…]` | Inspect where stamps actually landed (see below) |

Because the app is pure static output, `public/` can also be dropped onto any
static host — Netlify, S3, a company intranet — with no server-side component.
Asset paths are relative, so hosting under a sub-path works.

`.github/workflows/pages.yml` typechecks, tests, builds the standalone file and
publishes it to GitHub Pages on every push to `main`.

---

## Using it

1. **Drop a PDF** on the start screen, or click to pick one.
2. **Add a stamp.**
   - *Signatures → + New* — **Draw** freehand (mouse, trackpad, touch or
     stylus), **Type** in a script face, or **Upload** a PNG/JPEG. Upload has a
     *remove white background* toggle for photos of a signature on paper.
   - *Date & text → + Date* — pick a date, defaults to today, six formats.
     *+ Text* — any single line: name, place, reference number.
3. **Place it.** The new stamp is armed automatically — click anywhere on a
   page to drop it, centred on the cursor. You can also drag the sidebar
   thumbnail straight onto a page.
4. **Adjust.** Drag to move. Corner handle resizes with the aspect ratio
   locked. Arrow keys nudge, `Shift`+arrow nudges further. `Delete` removes.
   `Esc` clears the selection.
5. **Download signed PDF.**

A stamp can be placed as many times as you like. Each image is embedded once
and each font is embedded once, however many placements use it.

### Date formats

`17/08/2026` · `17-08-2026` · `17 Aug 2026` · `17 August 2026` ·
`Aug 17, 2026` · `2026-08-17`

Dates are handled as plain `{year, month, day}` parts and never as
`new Date("2026-08-17")`, which parses as UTC midnight and renders as the
previous day for anyone west of Greenwich.

---

## Signatures and text are written differently

Both place identically, but they are not the same thing in the output file.

| | Signatures | Date & text |
|---|---|---|
| Written as | embedded PNG image | text run, standard PDF font |
| Zoom and print | fixed resolution | vector, sharp at any size |
| Selectable, searchable | no | **yes** |
| Cost per stamp | kilobytes | a few hundred bytes |

Handwriting has to be an image. A date should not be, so it isn't.

---

## What this is not

This produces an **electronic signature**: a visible mark drawn into the page.

It is **not** a cryptographic digital signature. There is no PKCS#7 signature
dictionary, no certificate, no DSC or Aadhaar eSign integration. Adobe will not
show a green "signature valid" badge, the file is not tamper-evident, and no
audit trail is recorded.

That is the same category of signature most e-sign flows produce day to day,
and it is sufficient for many agreements — but if you need cryptographic
validity, the signing step has to move server-side with a real certificate, and
the audit trail (identity, IP, timestamp, consent) has to be recorded somewhere
this app deliberately does not have: a server.

Other limits worth knowing:

- **AcroForm fields are flattened** before stamping, so a form's own appearance
  streams cannot paint over the signature. If flattening fails on a malformed
  PDF, the stamp is still applied to the unflattened document.
- **Encrypted PDFs** are opened with `ignoreEncryption`. Files that genuinely
  need a password will fail to open.
- **Everything is held in browser memory.** Pages rasterise lazily as they
  approach the viewport, but a very large PDF is still a large allocation.

---

## How placement works

This is the part that is easy to get wrong, so it is worth stating precisely.
Three coordinate spaces are involved:

| Space | Origin | Y axis | Dimensions |
|---|---|---|---|
| **View** — what you drag in | top-left | down | after `/Rotate` is applied |
| **Normalised** — what is stored | top-left | down | `0..1` |
| **PDF** — what pdf-lib draws in | bottom-left | **up** | unrotated MediaBox |

Placements are stored **normalised**, so zoom level and device pixel ratio have
no effect on where a stamp lands. At save time `normBoxToPdf()` converts to
pdf-lib draw arguments and cancels out the page's `/Rotate`, so a stamp is
upright to the reader even on a rotated page.

Text needs one more step. `drawText` anchors on the **baseline**, not the box
corner, so the baseline offset is pushed through the same rotation via
`localToPdf()`. Font size follows from the box height, because the box is
defined as the font's full ascender-to-descender extent.

Text metrics come from the **same standard font pdf-lib embeds**, not from the
canvas. Canvas metrics differ from the AFM metrics, so measuring in the browser
would make the on-screen preview drift from the stamped result.

All four rotations are unit tested in `tests/coords.test.ts` against an
independently written inverse transform, rather than against the same algebra.

---

## Verifying a signed PDF

`tools/verify-placement.ts` opens a saved PDF, inflates its content streams,
composes the transformation matrices applied to each embedded image, reads the
text matrix of each text run, and reports where both actually land in view
space.

```bash
bun run verify signed.pdf                 # report every stamp and text run
bun run verify signed.pdf "17/08/2026"    # grade only these, exit 1 on failure
```

The percentages it prints should match the placement percentages in the UI.

A page's content stream also contains the document's **original** text, which
is indistinguishable from a stamp once written — hence the filter argument.
With no filter the run is a report and always exits 0.

To produce something to test against:

```bash
bun run fixture fixtures/sample.pdf   # pages at 0°, 90°, 180° and 270°
```

---

## Layout

```
src/client/
  lib/coords.ts        view <-> normalised <-> PDF space, all four rotations
  lib/stamp.ts         writes images and text into the PDF (pdf-lib)
  lib/pdf-render.ts    loads and rasterises pages (pdf.js)
  lib/bitmap.ts        canvas helpers: trim, background knockout
  lib/text-metrics.ts  standard-font metrics, shared with the stamper
  lib/text-preview.ts  preview whose box matches the PDF metrics exactly
  lib/date-format.ts   timezone-safe calendar formatting
  components/          React UI
src/standalone/        entry that inlines the pdf.js worker for the single file
src/server/index.ts    optional static host: CSP and path-traversal guard
build.ts               served build  -> public/dist/app.js
build-standalone.ts    single-file build -> dist/pdf-signer.html
tools/                 fixture generator, placement verifier
tests/                 bun:test
```

## Stack

Bun · TypeScript (strict, `noUncheckedIndexedAccess`) · React 19 ·
[pdf.js](https://mozilla.github.io/pdf.js/) for rendering ·
[pdf-lib](https://pdf-lib.js.org/) for writing · Elysia for the static host ·
Zod at the file-input boundary.

## Security posture

- No upload path. No analytics. No outbound requests. Verified by loading a
  document and finding the page had requested nothing at all.
- A strict CSP is sent with every response; `connect-src` is `'self'` only.
- The pdf.js worker ships with the app — inlined in the standalone build,
  served from `public/` otherwise. Never a CDN.
- Static paths are resolved and confirmed to stay inside `public/`; encoded and
  raw `../` traversal both fall through to the app shell.

## Licence

MIT — see [LICENSE](LICENSE).
