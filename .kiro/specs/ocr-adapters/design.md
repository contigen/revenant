# Design Document

## Overview

`ocr-adapters` connects a page image to the repair engine. It adds three workspace packages and one dispatcher command:

1. **`@revenant/ocr`** (`packages/ocr`) — the adapter contract (`OcrAdapter`, `OcrPage`, `OcrLine`), the row selector, the tesseract.js adapter, the bring-your-own-key vision adapter, the cache (key, entry format, cached adapter, stores), image preparation (grayscale, Otsu, EXIF orientation, DPI estimate) and the truth comparison. The main entry runs in a browser; `@revenant/ocr/node` adds the Node codec (`@napi-rs/canvas`), the file cache store and the local model paths.
2. **`@revenant/photo-to-playable`** (`apps/photo-to-playable`) — for now only the `repair` command: image → adapter → `selectRows` → `repairPage` → per-line report, with a JSON report and exit codes.
3. **`@revenant/corpus-images`** (`tools/corpus-images`) — `pnpm corpus:render` renders `corpus/page.pdf` to the committed synthetic PNG; `pnpm corpus:ocr` regenerates the committed cache entries and the sample manifest, and moves the sample to the real photo once `corpus/photos/straight.jpg` exists.
4. **`apps/cli/src/dispatch.ts`** gains `repair`.

The data flow is one-way: `@revenant/ocr` depends on `@revenant/core` (types) and `@revenant/repair` (`formatRawLine` and the `PageRepair` type for the comparison). The Dialect is injected, as in `@revenant/repair`. Nothing reaches the network unless a caller builds an enabled vision adapter with a key.

## Research and decisions

Everything in this section was checked on 2026-12-02 from the npm registry (`npm view`, `npm pack`), the packed sources of `tesseract.js` 7.0.0, `tesseract.js-core` 7.0.0 and `@tesseract.js-data/eng` 1.0.0, the GitHub API, the OpenAI API reference, and a scratch probe in `/tmp/ocrprobe` (not kept, not in the repository). The probe's numbers guide the design only; the numbers recorded in `docs/` come from the committed tests and scripts (`testing.md`).

### Versions, sizes and licences (VERIFY items, checked)

| Item                            | Version                                                                                 | Licence (source)                                                                                                                                                                                                                           | Size                                                                                                                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tesseract.js`                  | 7.0.0 (released 2025-12-15)                                                             | Apache-2.0 (`LICENSE.md` in the tarball, npm `license`)                                                                                                                                                                                    | 1,411,341 bytes unpacked; `dist/worker.min.js` 111,307 bytes                                                                                                                                                     |
| `tesseract.js-core`             | 7.0.0 (required `^7.0.0` by tesseract.js 7.0.0; npm `latest` tag still points at 6.1.2) | Apache-2.0 (`LICENSE`, npm `license`)                                                                                                                                                                                                      | 45,262,431 bytes unpacked. The LSTM-only browser builds are `tesseract-core-lstm.wasm.js` 3,896,484, `-simd-lstm.wasm.js` 3,899,472 and `-relaxedsimd-lstm.wasm.js` 3,905,767 bytes; a browser loads one of them |
| `@tesseract.js-data/eng`        | 1.0.0                                                                                   | npm `package.json` says MIT; its repository `naptha/tessdata` is Apache-2.0 (GitHub API `spdx_id`); the upstream `tesseract-ocr/tessdata_fast` `LICENSE` is Apache-2.0. The data is treated as Apache-2.0 and both statements are recorded | `4.0.0_best_int/eng.traineddata.gz` 2,952,873 bytes; `4.0.0/eng.traineddata.gz` (legacy + LSTM) 10,923,060 bytes                                                                                                 |
| tessdata_fast `eng.traineddata` | upstream `main`                                                                         | Apache-2.0                                                                                                                                                                                                                                 | 4,113,088 bytes (GitHub API), not published to npm                                                                                                                                                               |
| tessdata_best `eng.traineddata` | upstream `main`                                                                         | Apache-2.0 (repository README)                                                                                                                                                                                                             | 15,400,601 bytes (GitHub API), float model, slower                                                                                                                                                               |
| `@napi-rs/canvas`               | 1.2.1 (already in the lockfile as an optional dependency of `pdfjs-dist` 6.5.438)       | MIT (installed `package.json`)                                                                                                                                                                                                             | prebuilt Skia binary per platform (the `darwin-x64` package is 33 MB on disk); no compiler needed                                                                                                                |
| `pdfjs-dist`                    | 6.5.438 (already a dev dependency of `@revenant/typesetter`)                            | Apache-2.0                                                                                                                                                                                                                                 | —                                                                                                                                                                                                                |

All are compatible with the project's MIT licence. Apache-2.0 requires its licence text and any NOTICE to accompany redistributed copies; the hosted build that copies the Model_Files must keep `LICENSE` files beside them (recorded for the `apps` spec in Browser_Assets).

### Model supply: npm dependencies, not vendored files or a fetch script (assumption O1)

| Option                                                                                                | For                                                                                                                                               | Against                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Vendor the files in git                                                                               | Works with no install                                                                                                                             | About 3 MB of model and 12 MB of core builds in git history, upgraded by hand, invisible to the licence report                                               |
| Opt-in `pnpm ocr:fetch-model` into a git-ignored folder                                               | Small repository                                                                                                                                  | A second network path to secure and document; CI never has the model, so the real-OCR path is never exercised there; the hosted build needs the files anyway |
| **npm dependencies** (`tesseract.js`, which brings `tesseract.js-core`, and `@tesseract.js-data/eng`) | Pinned with integrity hashes in `pnpm-lock.yaml`; fetched by `pnpm install` with every other package; listed by the licence report; present in CI | `pnpm install` downloads about 60 MB more                                                                                                                    |

**Decision:** npm dependencies of `@revenant/ocr`. No runtime or test code fetches anything. `tesseractModelAvailable()` still guards the OCR_Project tests, so a pruned install skips them with a reason instead of failing. The hosted build (the `apps` spec) copies the files listed in `BROWSER_ASSETS` into its own static assets, so the demo fetches nothing beyond its own origin.

**Model choice (O2):** `4.0.0_best_int`, the integerised tessdata_best model. It is LSTM only (OEM 1), 2.95 MB gzipped, and is what tesseract.js itself downloads by default for OEM 1 (`src/worker-script/index.js`: `@tesseract.js-data/${lang}/4.0.0_best_int` when `langPath` is unset). tessdata_fast is smaller uncompressed (4.1 MB) but is not on npm, and naptha's README says the float tessdata_best gives at most marginal gains for much longer runtimes. The probe below read the synthetic page well with `best_int`, so nothing argues for a second model.

### Offline behaviour of tesseract.js 7.0.0 (read from the packed source)

- **Language data.** With `langPath` unset, the worker downloads from jsDelivr. In Node, a `langPath` that `is-url` does not recognise as a URL is read with `fs.readFile` (`<langPath>/eng.traineddata.gz`). In the browser `langPath` is always fetched, so it must be a same-origin URL.
- **Cache write.** The default `cacheMethod` is `write`, which writes `eng.traineddata` to `cachePath` (default `.`, the current directory) in Node. The adapter sets `cacheMethod: 'none'` so no file appears in the repository.
- **Core.** In Node, `getCore.js` `require`s `tesseract.js-core/tesseract-core-{relaxedsimd-,simd-,}lstm` from `node_modules`: no network. In the browser the core is loaded with `importScripts(corePath + '/tesseract-core-…-lstm.wasm.js')`, defaulting to jsDelivr, so `corePath` must be set.
- **Worker.** In Node the worker is `src/worker-script/node/index.js` inside the package. In the browser `workerPath` defaults to jsDelivr and must be set.
- **Images.** tesseract.js accepts an encoded PNG, JPEG, WebP, BMP, PBM or GIF buffer, not raw pixels (`docs/image-format.md`). Our preparation therefore ends by encoding a PNG.
- **Alternatives.** Each `Word` carries `choices`. The conversion never reads them (`tech.md`: candidates come only from the static confusion map).

### Scratch probe (2026-12-02, Node 24.2.0, macOS x64)

- `pdfjs-dist` 6.5.438 (`legacy/build/pdf.mjs`) with `@napi-rs/canvas` 1.2.1, `standardFontDataUrl` set to the package's `standard_fonts/`, page 1 of `corpus/page.pdf` at scale 300/72: 2480 × 3508 px, a 403,485-byte RGBA PNG, SHA-256 `ee71402c…`. Two runs gave identical bytes. Courier rendered correctly (checked by eye on a crop).
- `createWorker('eng', 1, { langPath: <@tesseract.js-data/eng>/4.0.0_best_int, cacheMethod: 'none', gzip: true })`, then PSM 6, the MVP_Charset whitelist, `preserve_interword_spaces: '1'`, `user_defined_dpi: '300'`, `rotateAuto: true`, output `blocks`. `globalThis.fetch` was replaced with a function that throws, and nothing failed. Worker start 0.44 s, recognition 9.3 s. The output had 34 lines in page order: the header, the 32 rows and the footer. In every line the number of word symbols equalled the number of non-space characters. Two runs gave identical text.
- Errors seen: `DATA` read as `ATA` on the DATA lines (a dropped character, which the repair engine cannot fix; Tesseract gave those lines confidence 0), `;` read as `:`, `(OO)` as `(00)`, `$` as `S`, and a space inserted next to a quote (`CANDLE. "`). `$`↔`S` is not in the Dialect's Confusion_Sets (assumption O11).
- The same page rotated by 4° with `@napi-rs/canvas`: `rotateAuto` measured −0.0699 rad (−4.0°), deskewed, and returned 34 lines in order with the bounding boxes of the straight page. Tesseract's own deskew is therefore enough for the planned `skewed.jpg` (about 10°, to be confirmed on the real photo).

### Image preparation: what Tesseract does and what we do (assumption O3)

| Step                                | Who                                                                                      | Why                                                                                                                                                                                                                                          |
| ----------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decode PNG, JPEG or WebP            | Image_Codec (`@napi-rs/canvas` in Node, the browser canvas in the `apps` spec)           | We need pixels for the steps below; `@napi-rs/canvas` ships prebuilt binaries, so there is no native build                                                                                                                                   |
| EXIF orientation                    | ours: `jpegOrientation` + `applyOrientation`, unless the codec already applies it        | Phone JPEGs are often stored sideways with an orientation tag; Tesseract's skew correction handles small angles only. Whether `@napi-rs/canvas` `loadImage` applies the tag is a VERIFY item; Requirement 6.7 fixes the behaviour either way |
| Grayscale                           | ours: `grayscale` (BT.601 integer luma)                                                  | Deterministic, removes colour casts from dim photos                                                                                                                                                                                          |
| Binarisation                        | Tesseract by default (Otsu inside Tesseract); ours optional (`binarize: true`, our Otsu) | Tesseract already thresholds; the option exists for dim photos and is measured before it becomes a default                                                                                                                                   |
| Deskew                              | Tesseract (`rotateAuto`, `GetGradient` after `FindLines`)                                | Verified at 4° in the probe                                                                                                                                                                                                                  |
| DPI hint                            | ours: `estimateDpi` = height / 11.69, clamped to 70–1200                                 | Tesseract warns and assumes 70 DPI when an image has no resolution; an A4 page filling the frame gives a good estimate                                                                                                                       |
| Upscaling, dewarping, glare removal | nobody (out of scope)                                                                    | `product.md`, "Honest limits"                                                                                                                                                                                                                |

### Recognition settings (Requirement 5.1)

PSM 6 ("a single uniform block of text") matches a page that is one monospaced block. It returned the header, rows and footer as separate lines in page order, and the Row_Selector removes the furniture. The whitelist is the 64 MVP_Charset characters `$20`–`$5F`: no lowercase letters, which the repair engine would fold to uppercase anyway. `preserve_interword_spaces: '1'` keeps runs of spaces, which matter inside quotes for the checksum. The default config is exported as `DEFAULT_TESSERACT_CONFIG` and is part of the Adapter_Identity, so changing a setting changes the Cache_Key.

### Per-character confidence from Tesseract (Requirements 5.6, 5.7)

Tesseract reports confidence per symbol (0–100) and does not report spaces as symbols. When a line's symbol count equals its non-space character count (true for all 68 lines in the two probe runs), symbols map in order onto non-space characters. A space takes the lower confidence of its nearest non-space neighbours, because an uncertain neighbour makes the spacing uncertain too. When the counts differ, every character falls back to the line confidence, so the contract (one value per UTF-16 code unit, 0–1) always holds.

### Vision adapter request (Requirement 7, assumptions O5 and O6)

The OpenAI API reference for `POST /v1/chat/completions` (developers.openai.com, read 2026-12-02) defines a user message whose `content` is an array of parts: `{ type: 'text', text }` and `{ type: 'image_url', image_url: { url, detail } }`, where `url` may be a base64 data URL and `detail` is `auto`, `low`, `high` or `original` (default `auto`; the supported values depend on the model). The current guides lead with the Responses API, but chat completions is the format that OpenAI-compatible third-party endpoints implement, so the adapter uses it. The request sends only `model` and `messages`, leaving out `temperature` and token limits that some models reject. `detail` defaults to `high`, which every vision model in the guide's table supports; `original` is recommended for OCR where a model supports it and can be configured. Model names change (the reference examples name models that did not exist when the project started), so no model is defaulted.

Prompt (Vision_Prompt, version `v1`):

> You are a transcription tool. The image is a printed page of a BASIC program listing. Transcribe the printed text exactly as printed, character for character, one printed line per output line, from top to bottom. Keep every line number, the program text and the short code printed at the right of each line. Keep spaces as printed. Do not correct spelling, syntax or typing errors, do not expand abbreviations, do not add or remove lines, and do not add any commentary or formatting.

The adapter removes one enclosing Markdown code fence, because models often add one despite the prompt; this is output framing, not a change to the text. Confidence is 0.5 for every character (O5) and `bbox` is `null` (O4). The key goes only into the `Authorization` header; error messages carry the status and at most 200 characters of the response body, with any occurrence of the key replaced by `***`.

### Cache key and entries (Requirements 9, 10)

`cacheKey = sha256hex(utf8(canonicalJson({ v: 1, adapter, config, options, image: sha256hex(bytes) })))`. Hashing the image first and the canonical JSON second means no length prefixes or separators are needed, and the key does not depend on property order. Web Crypto (`crypto.subtle.digest`) exists in browsers and in Node 24, so `cache.ts` needs no `node:crypto`. The adapter versions go into `provenance`, not into the key: upgrading tesseract.js keeps old entries readable, and `pnpm corpus:ocr` refreshes them, recording the new versions. Entries carry no timestamp so that regenerating an unchanged result gives an identical file (`testing.md`: no clock-dependent output).

### CLI: asynchronous command, synchronous I/O (assumption O7)

`Command.run` in `apps/cli/src/dispatch.ts` already returns `Promise<number>` and `runCli` awaits it, so `repair` can await `recognize` with no dispatcher change. `CliIo` stays synchronous: the command reads the image and writes the report with `io.readFile` and `io.writeFile`. The environment, `fetch` and the adapter factories go in a second argument, `RepairDeps`, so tests inject fakes and the dispatcher passes `nodeRepairDeps()`:

```ts
repair: {
  run: io => runRepair(io, nodeRepairDeps()),
  summary: 'OCR a listing photo and repair each line against its checksum',
},
```

`RepairIo` in the Photo_App is a structural copy of `CliIo`. Importing `CliIo` from `@revenant/typesetter-app` would make one app depend on another for a type; moving it into `apps/cli` would create a cycle, because `apps/cli` depends on both apps.

### Row selection (Requirement 3, assumption O9)

The header (`SEANCE - A REVENANT TYPE-IN … CODES: …`) and the footer (`PAGE 1 OF 1`) both start with letters that no confusion set maps to a digit. Line numbers misread as `l0`, `IO` or `S0` consist of Digit_Like characters. Taking Digit_Like from the Dialect's Confusion_Sets keeps one source of truth for confusions. A stray line that passes the rule reaches the repair engine, which marks it `UNRESOLVED` for the person to exclude, so the rule may err towards keeping a line.

### No network: how it is enforced and tested (Requirement 16)

- **By construction:** Node paths are filesystem paths; browser paths must be under a same-origin `assetBase`; the only `fetch` call in the package is in `vision.ts`, which cannot be built disabled or without a key.
- **By test:** the unit project replaces `globalThis.fetch` with a spy that throws during every adapter test, and Property 6 checks all non-vision configurations against it. In the OCR_Project, a setup file also patches `net.Socket.prototype.connect` and `dns.lookup` in the main thread. tesseract.js runs Tesseract in a worker thread that has its own globals, so the worker's only network path, the language download, is closed by Requirement 16.2 (a local `langPath`) and by the source reading above. Whether a `--import` preload reaches that worker thread is a VERIFY item; if it does, the OCR_Project uses one.
- **Search:** a unit test scans `packages/ocr/src`, `apps/photo-to-playable/src` and `tools/corpus-images/src` for `fetch(`, `http://` and `https://`, and allows only `vision.ts`, the default base URL constant and comments.

## Architecture

```mermaid
flowchart LR
  subgraph ocr["@revenant/ocr (packages/ocr)"]
    types["types.ts\nOcrPage, OcrLine, OcrAdapterError,\ncheckOcrPage, sniffMediaType"]
    rows["rows.ts\nselectRows"]
    image["image.ts\ngrayscale, otsu, binarize,\njpegOrientation, applyOrientation,\nestimateDpi"]
    tess["tesseract.ts\ncreateTesseractAdapter,\nfromTesseractPage,\nbrowserTesseractPaths"]
    vision["vision.ts\ncreateVisionAdapter,\nparseTranscript"]
    keys["keystore.ts\ncreateKeyStore"]
    cache["cache.ts\ncanonicalJson, cacheKey,\nentries, createCachedAdapter,\nmemoryCacheStore"]
    acc["accuracy.ts\ncompareWithTruth"]
    node["node/index.ts\nnodeCodec, fileCacheStore,\nnodeTesseractPaths,\ntesseractModelAvailable"]
  end
  core["@revenant/core\n(DialectPlugin, MVP charset)"]
  repair["@revenant/repair\n(repairPage, formatRawLine)"]
  tjs["tesseract.js 7 +\ntesseract.js-core +\n@tesseract.js-data/eng"]
  canvas["@napi-rs/canvas"]
  app["@revenant/photo-to-playable\nsrc/cli/repair.ts"]
  cli["apps/cli dispatch.ts\nCOMMANDS.repair"]
  tool["@revenant/corpus-images\nrender.ts, ocr.ts"]
  corpus[("corpus/\npage.pdf, truth.json,\nsynthetic/page-1.png,\nocr/*.json")]
  core --> rows
  core --> tess
  repair --> acc
  image --> tess
  tjs --> tess
  canvas --> node
  types --> rows & tess & vision & cache
  cli --> app
  app --> ocr
  app --> repair
  tool --> ocr
  tool --> corpus
  app -. reads .-> corpus
  vision -. "only when enabled + key" .-> net(("vision endpoint"))
```

`@revenant/ocr` imports no app and no tool. Only `src/node/` imports `node:` modules or `@napi-rs/canvas`. `pdfjs-dist` is used only by the Render_Tool.

### Repair command sequence

```mermaid
sequenceDiagram
  participant U as pnpm revenant repair
  participant R as runRepair
  participant A as OcrAdapter (cached? → tesseract | vision)
  participant S as selectRows
  participant P as repairPage
  U->>R: argv, RepairIo, RepairDeps
  R->>R: parse args, findDialect, read image, sniffMediaType
  R->>A: recognize(image, {})
  A-->>R: OcrPage
  R->>S: selectRows(page, dialect)
  S-->>R: rows, dropped
  R->>P: repairPage(rows, dialect)
  P-->>R: PageRepair
  R->>U: per-line lines, summary, optional JSON report, exit code
```

## Components and Interfaces

### packages/ocr/src/types.ts

```ts
export interface Bbox {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
}
export type OcrMediaType = 'image/png' | 'image/jpeg' | 'image/webp'
export interface OcrImage {
  readonly bytes: Uint8Array
  readonly mediaType: OcrMediaType
}
export interface OcrLine {
  readonly text: string
  readonly confidence: readonly number[]
  readonly bbox: Bbox | null
}
export interface OcrPage {
  readonly adapter: string
  readonly lines: readonly OcrLine[]
  readonly rotationRadians: number
}
export interface RecognizeOptions {
  readonly dpi?: number
}
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [k: string]: JsonValue }
export interface AdapterIdentity {
  readonly id: string
  readonly config: JsonValue
}
export interface OcrAdapter {
  readonly identity: AdapterIdentity
  provenance(): Readonly<Record<string, string>>
  recognize(image: OcrImage, options?: RecognizeOptions): Promise<OcrPage>
}
export type OcrErrorKind =
  | 'config'
  | 'decode'
  | 'engine'
  | 'http'
  | 'response'
  | 'cache-miss'
export class OcrAdapterError extends Error {
  readonly kind: OcrErrorKind
  readonly detail?: Readonly<Record<string, string | number>>
}
export function checkOcrPage(page: OcrPage): string[] // Req 2.3–2.5
export function sniffMediaType(bytes: Uint8Array): OcrMediaType | null // Req 2.7
export function validateRecognizeOptions(o: RecognizeOptions): void // dpi integer 70–1200, else config error
```

`OcrAdapterError` assigns its fields in the constructor body (no parameter properties, `erasableSyntaxOnly`). A type-level test (`test/types.test-d.ts` checked by `tsc`) asserts `OcrLine` is assignable to `RawLine` (Req 2.2).

### packages/ocr/src/rows.ts

```ts
export type DropReason = 'blank' | 'one-token' | 'no-line-number'
export interface RowSelection {
  readonly rows: readonly OcrLine[]
  readonly dropped: readonly { index: number; reason: DropReason }[]
}
export function digitLikeSet(dialect: DialectPlugin): ReadonlySet<string>
export function selectRows(page: OcrPage, dialect: DialectPlugin): RowSelection
```

`digitLikeSet` collects every one-code-unit key `k` of `dialect.confusionSets` whose members include an ASCII digit, plus `k.toLowerCase()` when `k` is an uppercase letter (Digit_Like folds case). The rule (Req 3.1): trim, split on `/\s+/`; zero tokens → `blank`; one → `one-token`; a first token longer than 5 or with a character that is neither a digit nor in the set → `no-line-number`. Kept lines are the same objects, in order.

### packages/ocr/src/image.ts

```ts
export interface Raster {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray
}
export interface ImageCodec {
  decode(image: OcrImage): Promise<Raster>
  encodePng(raster: Raster): Promise<Uint8Array>
}
export function grayscale(r: Raster): Raster // Req 6.4
export function otsuThreshold(r: Raster): number // 0–255, from the R channel of a gray raster
export function binarize(r: Raster, threshold: number): Raster // Req 6.5
export function jpegOrientation(bytes: Uint8Array): number // Req 6.6; walks APP1 Exif, both byte orders
export function applyOrientation(r: Raster, o: number): Raster // EXIF 1–8; 5–8 swap width and height
export function estimateDpi(r: Raster): number // round(height / 11.69), clamped 70–1200
```

All pure; no canvas. `otsuThreshold` uses the classic between-class-variance maximisation over a 256-bin histogram, lowest threshold on ties.

### packages/ocr/src/tesseract.ts

```ts
export const MVP_WHITELIST: string // the 64 characters $20–$5F, from MVP_CHARSET_MIN/MAX
export interface TesseractConfig {
  readonly lang: 'eng'
  readonly model: '4.0.0_best_int'
  readonly oem: 1
  readonly psm: 6
  readonly whitelist: string
  readonly preserveInterwordSpaces: true
  readonly rotateAuto: boolean
  readonly binarize: boolean
}
export const DEFAULT_TESSERACT_CONFIG: TesseractConfig // rotateAuto true, binarize false
export function tesseractIdentity(config?: TesseractConfig): AdapterIdentity // { id: 'tesseract', config }
export interface TesseractPaths {
  readonly langPath: string
  readonly workerPath?: string
  readonly corePath?: string
  readonly versions: Readonly<Record<string, string>>
}
export function browserTesseractPaths(
  assetBase: string,
  versions: Readonly<Record<string, string>>,
): TesseractPaths // Req 4.3, 4.4
export const BROWSER_ASSETS: readonly {
  readonly from: string
  readonly to: string
}[]
// tesseract.js/dist/worker.min.js → tesseract/worker.min.js
// tesseract.js-core/tesseract-core{,-simd,-relaxedsimd}-lstm.wasm.js → tesseract/core/…
// @tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz → tesseract/lang/eng.traineddata.gz
// each package's LICENSE → tesseract/licenses/<package>.LICENSE
export interface TesseractWorkerLike {
  setParameters(p: Record<string, string>): Promise<unknown>
  recognize(
    image: Uint8Array,
    options: { rotateAuto: boolean },
    output: { blocks: true; text: false },
  ): Promise<{ data: TesseractPageData }>
  terminate(): Promise<unknown>
}
export type CreateWorkerLike = (
  lang: string,
  oem: number,
  options: Record<string, unknown>,
) => Promise<TesseractWorkerLike>
export interface TesseractAdapterOptions {
  readonly paths: TesseractPaths
  readonly config?: TesseractConfig
  readonly codec?: ImageCodec
  readonly createWorker?: CreateWorkerLike
}
export function createTesseractAdapter(
  o: TesseractAdapterOptions,
): OcrAdapter & { close(): Promise<void> }
export interface TesseractPageData {
  blocks: TesseractBlock[] | null
  rotateRadians?: number | null
} // the subset read
export function fromTesseractPage(data: TesseractPageData): OcrPage
```

- `createWorker` defaults to `tesseract.js`'s `createWorker`. The worker is created lazily on the first `recognize` with `{ langPath, workerPath?, corePath?, cacheMethod: 'none', gzip: true, logger: () => {} }`, then `setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist, preserve_interword_spaces: '1' })`. Calls are serialised on one worker (a promise chain), so `user_defined_dpi`, set per call, cannot leak between concurrent calls.
- Per call: validate options; with a codec, `decode` → `grayscale` → optional `binarize(otsuThreshold)` → `encodePng`, and DPI = `options.dpi ?? estimateDpi(raster)`; without a codec, the original bytes and DPI = `options.dpi` (unset when absent). Errors from `decode` become `decode`; errors from the worker become `engine`.
- `fromTesseractPage` walks `blocks → paragraphs → lines`, strips one trailing `\n`, drops empty lines, maps confidence per Req 5.6/5.7, copies the `bbox`, and takes `rotationRadians` from `rotateRadians ?? 0`. `TesseractBlock` declares only the fields read (`paragraphs[].lines[].{ text, confidence, bbox, words[].symbols[].confidence }`); `choices` is not declared, so it cannot be read by accident.

### packages/ocr/src/vision.ts

```ts
export const VISION_PROMPT: string
export const VISION_PROMPT_VERSION = 'v1'
export const DEFAULT_VISION_BASE_URL = 'https://api.openai.com/v1'
export type VisionDetail = 'auto' | 'low' | 'high' | 'original'
export type FetchLike = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>
export interface VisionAdapterOptions {
  readonly enabled: boolean
  readonly apiKey: string
  readonly model: string
  readonly baseUrl?: string
  readonly detail?: VisionDetail
  readonly fetch: FetchLike
}
export function createVisionAdapter(o: VisionAdapterOptions): OcrAdapter // Req 7.1–7.8
export function parseTranscript(content: string): OcrLine[] // fence strip, split, drop blank, 0.5, null bbox
```

Base64 encoding uses a chunked `btoa` over `String.fromCharCode` slices (browser and Node 24 both have `btoa`), not `Buffer`. The trailing `/` of `baseUrl` is removed before `/chat/completions` is appended. The identity is `{ id: 'vision', config: { model, baseUrl, detail, prompt: 'v1' } }`; provenance is `{ promptVersion: 'v1' }`.

### packages/ocr/src/keystore.ts

```ts
export interface StorageLike {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  removeItem(k: string): void
}
export interface KeyStore {
  get(): string | undefined
  set(key: string, o: { remember: boolean }): void
  clear(): void
}
export function createKeyStore(o?: {
  storage?: StorageLike
  storageKey?: string
}): KeyStore // Req 8
```

### packages/ocr/src/cache.ts

```ts
export function canonicalJson(value: unknown, indent?: number): string // Req 9.2
export function sha256Hex(bytes: Uint8Array): Promise<string> // crypto.subtle
export function cacheKey(
  image: OcrImage,
  identity: AdapterIdentity,
  options: RecognizeOptions,
): Promise<string>
export interface CacheEntry {
  readonly schemaVersion: 1
  readonly key: string
  readonly identity: AdapterIdentity
  readonly options: RecognizeOptions
  readonly image: {
    readonly sha256: string
    readonly byteLength: number
    readonly mediaType: OcrMediaType
  }
  readonly provenance: Readonly<Record<string, string>>
  readonly page: OcrPage
}
export function serializeCacheEntry(e: CacheEntry): string // canonicalJson(e, 2) + '\n'
export function parseCacheEntry(text: string): CacheEntry // schema + checkOcrPage
export interface CacheStore {
  get(key: string): Promise<string | undefined>
  put(key: string, json: string): Promise<void>
}
export function memoryCacheStore(
  entries?: Readonly<Record<string, string>>,
): CacheStore & { readonly size: number }
export interface CachedAdapterOptions {
  readonly store: CacheStore
  readonly inner?: OcrAdapter
  readonly identity?: AdapterIdentity
  readonly readOnly?: boolean
}
export function createCachedAdapter(
  o: CachedAdapterOptions,
): OcrAdapter & { readonly lastHit: boolean | undefined }
```

On a hit, the entry is parsed and its `key` compared with the computed key (a renamed or copied file cannot answer for another image). `lastHit` lets the CLI print `cache hit` or `cache miss`. `provenance()` returns the inner adapter's provenance when there is one and `{ source: 'cache' }` otherwise.

### packages/ocr/src/accuracy.ts

```ts
export interface TruthLine {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}
export function rowString(line: { text: string } | TruthLine): string // Glossary Row_String
export function levenshtein(a: string, b: string): number // UTF-16 code units, unit costs
export interface AccuracyReport {
  readonly label: 'synthetic' | 'photo' | 'unlabelled'
  readonly truthLines: number
  readonly paired: number
  readonly unpairedTruth: number
  readonly unpairedOcr: number
  readonly before: {
    readonly exact: number
    readonly charErrors: number
    readonly truthChars: number
    readonly cer: number
  }
  readonly after?: {
    readonly verifiedTruth: number
    readonly verifiedOther: number
    readonly ambiguousTruth: number
    readonly ambiguousNoTruth: number
    readonly unresolved: number
    readonly unpaired: number
    readonly charErrors: number
    readonly cer: number
  }
  readonly pairs: readonly {
    readonly ocr: number | null
    readonly truth: number | null
  }[]
}
export function compareWithTruth(
  lines: readonly { text: string }[],
  truth: readonly TruthLine[],
  repair?: PageRepair,
  label?: AccuracyReport['label'],
): AccuracyReport
```

The alignment is an `O(n·m)` dynamic programme over `n` OCR rows and `m` truth rows (32 × 34 here), with the tie order of Req 14.2 applied when filling the table and when tracing back. With `truthChars = 0` (empty truth) the CER is 0 when there are no OCR lines and `charErrors` otherwise (documented; not a ratio). `after` uses the repair line at the same index as the OCR row, because `repairPage` keeps input order.

### packages/ocr/src/index.ts and src/node/index.ts

The barrel lists every public name explicitly with `.ts` paths. `src/node/index.ts` exports:

```ts
export function nodeCodec(): Promise<ImageCodec> // dynamic import of @napi-rs/canvas; loadImage → getImageData; orientation per Req 6.7
export function canvasAvailable(): Promise<boolean>
export function nodeTesseractPaths(): TesseractPaths // createRequire(import.meta.url).resolve('@tesseract.js-data/eng/package.json') → 4.0.0_best_int; versions from installed package.json files
export function tesseractModelAvailable(): boolean // the eng .gz file and tesseract.js-core resolve
export function fileCacheStore(dir: string): CacheStore // <dir>/<key>.json, mkdir -p on put, ENOENT → undefined
export function installedVersion(pkg: string): string
```

### apps/photo-to-playable

- `src/cli/repair.ts`: `REPAIR_USAGE`, `RepairIo` (structural `CliIo`), `RepairDeps`, `runRepair(io, deps): Promise<0 | 1 | 2 | 3>`. Argument parsing follows `apps/typesetter/src/cli/typeset.ts` (value options `--dialect`, `--adapter`, `--json`, `--cache`; one positional; repeated options rejected).
- `src/cli/report.ts` (pure): `formatLineResult(row, lineRepair)` → printed lines; `summarise(page, dropped)`; `buildReport(...)` → the JSON report object (Req 13.6).
- `src/cli/node-deps.ts`: `nodeRepairDeps()` → `{ env: process.env, fetch: globalThis.fetch, codec: nodeCodec, tesseractPaths: nodeTesseractPaths, fileStore: fileCacheStore, createTesseract: createTesseractAdapter }`. Only `runRepair` decides whether `fetch` is ever handed to an adapter: only for `--adapter vision` with both variables set.

```ts
export interface RepairDeps {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly fetch: FetchLike
  readonly codec: () => Promise<ImageCodec>
  readonly tesseractPaths: () => TesseractPaths
  readonly fileStore: (dir: string) => CacheStore
  readonly createTesseract: (
    o: TesseractAdapterOptions,
  ) => OcrAdapter & { close(): Promise<void> }
}
```

Printed line format, one result per Listing_Row (`<n>` is the 1-based row index, padded):

```text
 3 VERIFIED    <row string as read>
 5 VERIFIED    before: <row string as read>
               after:  <chosen candidate row string>
 9 AMBIGUOUS   <row string as read>   (2 candidates)
12 UNRESOLVED  <row string as read>   (no-match)
```

The summary reads `32 rows: 29 VERIFIED, 2 AMBIGUOUS, 1 UNRESOLVED; 2 lines dropped; adapter tesseract (cache hit); exportable: no`. The adapter is closed in a `finally` block.

### tools/corpus-images

- `src/render.ts`: `renderPdfPage(pdf: Uint8Array, { page: 1, dpi: 300 }): Promise<{ png: Uint8Array; width; height }>` using `pdfjs-dist/legacy/build/pdf.mjs`, `getDocument({ data, standardFontDataUrl, useSystemFonts: false, disableFontFace: true, isEvalSupported: false })`, a white fill, then `page.render`.
- `src/render-cli.ts`: writes `corpus/synthetic/page-1.png` and prints Req 11.4.
- `src/ocr.ts`: `regenerateCorpusOcr(deps)` with injected file system, adapter factory and output, so the photo-absent path is tested without Tesseract; `src/ocr-cli.ts` is the entry.
- Root `package.json` scripts: `"corpus:render": "node --disable-warning=ExperimentalWarning tools/corpus-images/src/render-cli.ts"` and `"corpus:ocr": "node --disable-warning=ExperimentalWarning tools/corpus-images/src/ocr-cli.ts"`.

## Data Models

### Ocr_Page (JSON form, as stored in a Cache_Entry)

```json
{
  "adapter": "tesseract",
  "lines": [
    {
      "bbox": { "x0": 220, "x1": 2262, "y0": 407, "y1": 440 },
      "confidence": [0.96, 0.95, 0.95, 0.97],
      "text": "10 X"
    }
  ],
  "rotationRadians": 0
}
```

### Cache_Entry (`corpus/ocr/<key>.json`)

```json
{
  "identity": {
    "config": {
      "binarize": false,
      "lang": "eng",
      "model": "4.0.0_best_int",
      "oem": 1,
      "preserveInterwordSpaces": true,
      "psm": 6,
      "rotateAuto": true,
      "whitelist": " !\"#…_"
    },
    "id": "tesseract"
  },
  "image": { "byteLength": 403485, "mediaType": "image/png", "sha256": "…" },
  "key": "…",
  "options": {},
  "page": { "…": "Ocr_Page" },
  "provenance": {
    "langData": "@tesseract.js-data/eng@1.0.0 4.0.0_best_int",
    "tesseract.js": "7.0.0",
    "tesseract.js-core": "7.0.0"
  },
  "schemaVersion": 1
}
```

### Sample_Manifest (`corpus/ocr/sample.json`)

```json
{
  "image": "corpus/synthetic/page-1.png",
  "key": "…",
  "label": "synthetic",
  "note": "SYNTHETIC render of corpus/page.pdf, not a photo; replaced by corpus/photos/straight.jpg after H2",
  "schemaVersion": 1
}
```

### Repair report (`--json <out>`)

```ts
interface RepairReport {
  schemaVersion: 1
  image: {
    path: string
    sha256: string
    byteLength: number
    mediaType: OcrMediaType
  }
  adapter: AdapterIdentity & { cache: 'hit' | 'miss' | 'none' }
  dialect: string
  dropped: { index: number; reason: DropReason; text: string }[]
  lines: {
    index: number
    status: 'VERIFIED' | 'AMBIGUOUS' | 'UNRESOLVED'
    before: string
    after?: string
    candidates: string[]
    unresolvedReason?: string
  }[]
  summary: {
    verified: number
    ambiguous: number
    unresolved: number
    dropped: number
    exportable: boolean
  }
  repair: PageRepair
}
```

### Exit codes of `repair`

| Code | Meaning                                                                                                                                                    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | the page is exportable (every included line `VERIFIED`, order consistent)                                                                                  |
| 1    | the page needs a person, or the input gave no usable result: not PNG/JPEG/WebP, decode failure, no Listing_Row, cache miss, vision `http`/`response` error |
| 2    | usage: arguments, unknown dialect or adapter, vision without `REVENANT_VISION_API_KEY` or `REVENANT_VISION_MODEL`                                          |
| 3    | I/O: the image, the cache directory or the report path                                                                                                     |
| 4    | internal error (thrown; mapped by the dispatcher)                                                                                                          |

### Environment variables (vision only)

| Variable                   | Required                    | Default                     |
| -------------------------- | --------------------------- | --------------------------- |
| `REVENANT_VISION_API_KEY`  | yes, for `--adapter vision` | —                           |
| `REVENANT_VISION_MODEL`    | yes, for `--adapter vision` | —                           |
| `REVENANT_VISION_BASE_URL` | no                          | `https://api.openai.com/v1` |

## Correctness Properties

_A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees._

The prework merged overlapping criteria: the cross-adapter contract (Req 2.3, 2.4) is one property over every adapter, while the exact Tesseract mapping (Req 5.4–5.8) is a separate model-based property; the cache key's determinism and order invariance (Req 9.1, 9.2) are one property; the hit, miss and identity rules (Req 10.3, 10.4, 10.6) are one; the disabled-vision and no-network rules (Req 7.2, 16.1) are one. Each property below is one fast-check test of at least 100 runs in `packages/ocr/test/properties/`. Generators live in `packages/ocr/test/arbitraries.ts` and build every listing-like line in memory.

### Property 1: Row selection keeps exactly the listing rows

_For any_ page made of generated listing rows (a line number of 1 to 5 characters, each a digit or a Digit_Like character of the Dialect, followed by at least one more token) interleaved in any order with generated non-listing lines (blank, a single token, or a first token that is longer than 5 characters or holds a character that is neither a digit nor Digit_Like), `selectRows(page, computeC64Proofreader2)` returns the listing rows as the same objects in their page order, and returns every other line's index with the reason matching its class.

**Validates: Requirements 3.1, 3.2, 15.1**

### Property 2: Cache key is deterministic, order-blind and input-sensitive

_For any_ image bytes, adapter id, JSON config and Recognize_Options, `cacheKey` returns the same 64-character lowercase hex string on repeated calls and when the config's and options' object keys are inserted in a different order; and changing one byte of the image, the adapter id, any config value or the `dpi` gives a different key.

**Validates: Requirements 9.1, 9.2, 15.2**

### Property 3: Cached adapter calls the inner adapter once per distinct key

_For any_ sequence of `recognize` calls drawn from a small set of images and options, on a Cached_Adapter over a memory store and a counting fake inner adapter, the inner adapter is called exactly once for each distinct Cache_Key (zero times when `readOnly` is set and the store was pre-filled), every call resolves to a page deep-equal to the inner adapter's page for that key, and the Cached_Adapter's identity equals the inner adapter's identity.

**Validates: Requirements 10.3, 10.4, 10.6, 15.3**

### Property 4: Cache entry round trip

_For any_ valid Cache_Entry (generated identity, options, image facts, provenance and a page satisfying the contract), `parseCacheEntry(serializeCacheEntry(e))` deep-equals `e`, and for the serialised text `s = serializeCacheEntry(e)`, `serializeCacheEntry(parseCacheEntry(s)) === s`.

**Validates: Requirements 9.2, 9.3, 15.4**

### Property 5: Every adapter's output meets the page contract

_For any_ generated input, the page from a fake adapter returning generated valid lines, from a Cached_Adapter over that fake (first and second call), from a Vision_Adapter whose fake `fetch` returns a generated transcript, and from `fromTesseractPage` over generated Tesseract block data (including mismatched symbol counts, empty lines and out-of-range confidences such as −5 or 140) passes `checkOcrPage` with no violation.

**Validates: Requirements 2.3, 2.4, 5.6, 5.7, 7.5, 15.5**

### Property 6: No network unless vision is enabled with a key and a model

_For any_ adapter configuration — Tesseract with a fake worker, a fake adapter, a Cached*Adapter over either, or a vision configuration in which `enabled` is not `true`, the key is empty or the model is empty — building the adapter and awaiting `recognize` (or the thrown `config` error) calls neither the injected `fetch` spy nor `globalThis.fetch`; and \_for any* vision configuration with `enabled: true`, a non-empty key and a non-empty model, each uncached `recognize` calls the injected `fetch` exactly once, with the URL `<baseUrl>/chat/completions`.

**Validates: Requirements 7.2, 7.3, 16.1, 15.6**

### Property 7: Vision transcription round trip

_For any_ list of transcript lines that hold no line break and are not empty after trimming, a Vision_Adapter whose fake `fetch` returns them joined by `\n` (optionally `\r\n`, optionally inside one Markdown code fence, optionally with blank lines between) returns lines whose texts equal the transcript lines in order, each with confidence 0.5 per UTF-16 code unit and `bbox` null.

**Validates: Requirements 7.5, 15.7**

### Property 8: Tesseract conversion follows the reference mapping

_For any_ generated Tesseract block data (blocks of paragraphs of lines, each with text, a line confidence, a bbox and words of symbols with confidences, plus `choices` filled with arbitrary data), `fromTesseractPage` returns one line per Tesseract line with non-empty text, in block, paragraph and line order, with the text minus its trailing line break and the same bbox; its confidences equal a reference implementation of Requirement 5.6 when the symbol count equals the non-space count and of Requirement 5.7 otherwise; and changing every `choices` entry does not change the result.

**Validates: Requirements 5.4, 5.5, 5.6, 5.7, 5.8, 15.8**

### Property 9: Accuracy metric identity and bounds

_For any_ list of truth lines (line number, `lintOk` text, the Dialect's checksum as code), comparing their own Row*Strings with them and with `repairPage` of those Row_Strings reports every truth line paired and exact, every line `VERIFIED` with the truth, and a character error rate of 0 before and after repair; and \_for any* lists of OCR lines and truth lines, `paired + unpairedTruth` equals the truth count, `paired + unpairedOcr` equals the OCR count, `0 ≤ exact ≤ paired`, the six `after` counts add up to the truth count, every error rate is at least 0, and, when no OCR line has an empty Row_String (no Listing_Row does), the before rate is 0 exactly when every truth line is paired and exact and no OCR line is unpaired.

**Validates: Requirements 14.2, 14.3, 14.4, 15.9**

## Error Handling

| Situation                                                        | Where                                      | Result                                                                                                                           |
| ---------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `dpi` not an integer from 70 to 1200                             | `validateRecognizeOptions` (every adapter) | `OcrAdapterError('config')`                                                                                                      |
| `assetBase` not same-origin                                      | `browserTesseractPaths`                    | `OcrAdapterError('config')`                                                                                                      |
| Vision disabled, no key or no model                              | `createVisionAdapter`                      | `OcrAdapterError('config')`; `fetch` not called                                                                                  |
| Cached adapter with neither `inner` nor `identity`               | `createCachedAdapter`                      | `OcrAdapterError('config')`                                                                                                      |
| `recognize` after `close()`                                      | Tesseract_Adapter                          | `OcrAdapterError('config')`                                                                                                      |
| Codec cannot decode                                              | Tesseract_Adapter with codec               | `OcrAdapterError('decode')`, cause attached                                                                                      |
| Worker creation or recognition throws                            | Tesseract_Adapter                          | `OcrAdapterError('engine')`, cause attached; the worker is terminated and recreated on the next call                             |
| Non-2xx response                                                 | Vision_Adapter                             | `OcrAdapterError('http')` with `status`; body excerpt ≤ 200 characters with the key masked                                       |
| Body is not JSON or lacks `choices[0].message.content`           | Vision_Adapter                             | `OcrAdapterError('response')`                                                                                                    |
| Cache miss without inner                                         | Cached_Adapter                             | `OcrAdapterError('cache-miss')` with the key                                                                                     |
| Stored entry fails the schema or its `key` differs               | Cached_Adapter                             | treated as a miss (the inner adapter runs and overwrites it unless `readOnly`); without inner, `cache-miss` naming the bad field |
| Malformed entry text                                             | `parseCacheEntry`                          | `OcrAdapterError('response')` naming the first bad field                                                                         |
| Media type not PNG/JPEG/WebP                                     | Repair_Command                             | stderr message, exit 1                                                                                                           |
| No Listing_Row                                                   | Repair_Command                             | stderr message naming the dropped-line count, exit 1                                                                             |
| `decode`, `engine`, `http`, `response`, `cache-miss`             | Repair_Command                             | stderr message with the kind and detail, exit 1                                                                                  |
| Bad arguments, unknown dialect/adapter, vision variables missing | Repair_Command                             | problem + usage on stderr, exit 2                                                                                                |
| Image unreadable, cache dir or report unwritable                 | Repair_Command                             | path + system error on stderr, exit 3                                                                                            |
| Anything else thrown                                             | CLI_Dispatcher                             | stack on stderr, exit 4                                                                                                          |
| Photos absent                                                    | `pnpm corpus:ocr`                          | message naming H2, sample stays synthetic, exit 0                                                                                |
| Model files or canvas absent                                     | OCR_Project tests                          | `describe.skipIf` with the reason in the title                                                                                   |

No error message, report or cache entry contains the API key; a unit test passes a key that also appears in the response body and checks every output for it.

## Testing Strategy

PBT applies: row selection, cache keys, serialisation, conversion of engine output, response parsing and the metric are pure functions over large input spaces. Tesseract itself, the canvas codec, the PDF render and the CLI's file handling are tested with examples and integration tests instead.

- **Library and configuration:** `fast-check` 4.11.0, at least 100 runs per property (`{ numRuns: 100 }` or more). One property per file, `packages/ocr/test/properties/pNN-<name>.test.ts`, headed `// Feature: ocr-adapters, Property N: <statement>` then `// **Validates: Requirements X.Y**`. Files: `p01-row-selection`, `p02-cache-key`, `p03-cache-hit-miss`, `p04-cache-roundtrip`, `p05-adapter-contract`, `p06-no-network`, `p07-vision-roundtrip`, `p08-tesseract-conversion`, `p09-accuracy-metric`.
- **Unit project (`packages/ocr`, runs in CI, no Tesseract):** `types.test.ts` (`checkOcrPage` per violation, `sniffMediaType`), `rows.test.ts` (corpus page furniture from `@revenant/typesetter`'s `pageText`, stub-dialect case), `image.test.ts` (grayscale, Otsu on a bimodal raster, binarize, `jpegOrientation` on crafted headers 1–8 in both byte orders, `applyOrientation` dimensions and an inverse pair, `estimateDpi`), `tesseract.test.ts` (fake `createWorker`: worker options, parameters, `rotateAuto`, DPI, codec pipeline order, `close`, error kinds; `browserTesseractPaths`; `BROWSER_ASSETS` sources resolve), `vision.test.ts` (request shape, prompt, errors, key masking, identity), `keystore.test.ts`, `cache.test.ts` (a key checked against an independent `node:crypto` computation in the test, store behaviour, parse errors), `accuracy.test.ts` (a one-edit line, an unpaired line, empty truth), `sample.test.ts` (Req 12.5: manifest key and committed entry), `source-scan.test.ts` (no `node:` or canvas import outside `src/node/`; the network-string scan of the design).
- **OCR_Project (`packages/ocr/test/ocr/`, skips with a reason when the model or canvas is absent; CI has both after `pnpm install`):** `node-codec.test.ts` (decode the Synthetic_Render to 2480 × 3508; an in-memory JPEG with an EXIF orientation-6 segment spliced in decodes with swapped dimensions, Req 6.7), `file-store.test.ts` (temporary directory), `tesseract.real.test.ts` (recognise the Synthetic_Render offline with the network guard set; the page passes `checkOcrPage`; at least one line is kept by `selectRows`; no accuracy is asserted, because WASM builds differ by CPU), and `synthetic-accuracy.test.ts` (Req 14.6: reads the committed entry, so it does not need Tesseract, but lives here because it prints a report). Timeouts: 120 s for the Tesseract test.
- **Photo_App (`apps/photo-to-playable/test/`):** `repair.test.ts` with a fake `RepairIo` and fake `RepairDeps` (fake adapter pages built from `corpus/truth.json` with a few confusions): every exit code, `--help`, each usage error, the vision notice and the missing-variable error, `--json` report contents, a `cached` miss, the printed before/after lines; `repair.cached.test.ts` runs the real command on the committed Sample_Manifest image with `--adapter cached` (no Tesseract) and checks the report shape. `apps/cli/test/main.test.ts` gains a check that `repair` is listed.
- **Render_Tool (`tools/corpus-images/test/`):** `render.test.ts` (skips without canvas: renders twice, identical bytes, 2480 × 3508, PNG signature) and `ocr.test.ts` (injected deps: photo-absent path prints H2 and keeps the synthetic manifest; photo-present path with a fake adapter switches the manifest to `photo`).
- **Listing guard:** test files hold fewer than 10 listing-shaped lines (Req 15.12); larger inputs come from `corpus/truth.json` and the committed cache, or from generators.
- **Recorded numbers:** the synthetic accuracy report, the render facts and the real-Tesseract timing go into `docs/decisions.md` with the command that produced them, labelled synthetic. No threshold is asserted on them.

### VERIFY items (checked during implementation and recorded in `docs/decisions.md`)

1. `@napi-rs/canvas` `loadImage` and EXIF orientation: does it rotate an orientation-6 JPEG? The Node_Codec applies `applyOrientation` only if it does not; Req 6.7's test fixes the outcome.
2. `import { createWorker } from 'tesseract.js'` type-checks under TypeScript 7 with `verbatimModuleSyntax` (the package ships `export =` typings). Fallback: a default import.
3. Whether a `--import` preload reaches tesseract.js's worker thread, for the OCR_Project network guard (Testing Strategy above).
4. `pnpm install` with pnpm 10 ignores `tesseract.js`'s `opencollective-postinstall` script; no build script is approved.
5. Tesseract output on the CI runner (Linux, possibly a different WASM build) still passes the contract; only the contract is asserted.
6. Tesseract output on the real `straight.jpg`, `skewed.jpg` and `dim.jpg` once H2 is done (`pnpm corpus:ocr`); real-photo accuracy remains G1, outside this spec.
