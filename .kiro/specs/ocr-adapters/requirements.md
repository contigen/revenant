# Requirements Document

## Introduction

The `ocr-adapters` feature turns an image of a printed listing page into the `RawLine` values that `@revenant/repair` consumes, and adds the first App A command (handoff §3.3, §5 "OCR", Phase 0.6; Appendix A spec 04; `.kiro/steering/tech.md`, "OCR" and "Network").

A new package, `@revenant/ocr` (`packages/ocr`), defines one adapter interface, `recognize(image, options) → Promise<OcrPage>`, whose lines are structurally `RawLine`s with a per-character confidence and a bounding box. It provides three adapters behind that interface:

- a **tesseract.js adapter**, the baseline, which runs on the device in the browser and in Node with every model and code file supplied locally;
- an optional **bring-your-own-key vision adapter**, off by default, which is the only path that sends an image off the device;
- a **cached adapter** that wraps either one, keyed by a SHA-256 over the image bytes, the adapter identity and the options, so that the hosted demo's bundled sample needs no OCR engine, no key and no network.

The package also selects the listing rows of a page (dropping the header, the footer and noise), and compares an OCR page and a repaired page with `corpus/truth.json` (exact lines before and after repair, character error rate). A new tool renders `corpus/page.pdf` to a PNG, the clearly labelled synthetic stand-in for the person's photo `corpus/photos/straight.jpg` (human stop H2, not yet taken). A new app package, `apps/photo-to-playable`, owns the `pnpm revenant repair <image>` command, which prints each line's status with its text before and after repair and can write a JSON report.

Out of scope: the React UI of App A and its in-browser image decoding and asset copying (the `apps` spec), the emulator bridge, `pnpm eval` and real-photo accuracy numbers (G1), confusion-map tuning, and OCR of any page other than the project's own.

### Assumptions

- **O1 (how the model and core are supplied):** `tesseract.js` 7.0.0 (which depends on `tesseract.js-core` 7.0.0) and `@tesseract.js-data/eng` 1.0.0 are ordinary npm dependencies of `@revenant/ocr`, pinned by the lockfile. `pnpm install` fetches them with every other dependency. Nothing is fetched at runtime or in tests, no model binary is committed to git, and no separate fetch script exists. The design compares this with vendoring and with an opt-in `pnpm ocr:fetch-model`.
- **O2 (which model):** the eng model is `4.0.0_best_int` from `@tesseract.js-data/eng`: the integerised tessdata_best model, LSTM only, 2,952,873 bytes gzipped. It is tesseract.js's own default for the LSTM engine. The design records the size comparison with tessdata_fast and tessdata_best.
- **O3 (what Tesseract does and what we do):** Tesseract decodes the image, binarises it and corrects skew (the tesseract.js `rotateAuto` option). The OCR_Package corrects the EXIF orientation, converts the image to grayscale, can optionally apply an Otsu threshold, and estimates a DPI hint. Image decoding and encoding sit behind an injected Image_Codec. The Node_Codec uses the prebuilt `@napi-rs/canvas`; the browser codec belongs to the `apps` spec.
- **O4 (bounding boxes):** `OcrLine.bbox` is a pixel box in the image Tesseract recognised (after deskew), or `null` when the adapter has no geometry (the vision adapter).
- **O5 (vision confidence):** a vision model reports no per-character confidence, so the Vision_Adapter gives every character the confidence 0.5. This is the value the Repair_Engine already assumes when confidence is missing, so ranking is unchanged and no confidence threshold of 0.5 or more freezes a vision character.
- **O6 (vision configuration):** the request is an OpenAI-compatible chat-completions request. The base URL defaults to `https://api.openai.com/v1`. No model has a default, because model names change; the caller names one. The command line reads `REVENANT_VISION_API_KEY`, `REVENANT_VISION_MODEL` and the optional `REVENANT_VISION_BASE_URL`.
- **O7 (CLI I/O):** the dispatcher's `Command.run` already returns a `Promise<number>`, so an asynchronous command needs no dispatcher change. The synchronous `CliIo` stays unchanged. The Repair_Command declares a structurally identical I/O interface, so it does not depend on `@revenant/typesetter-app`. It takes a second, injected `RepairDeps` argument (environment, `fetch`, adapter factories), and `dispatch.ts` passes the Node defaults.
- **O8 (where generated images and cache entries live):** the Synthetic_Render is committed at `corpus/synthetic/page-1.png` and regenerated with `pnpm corpus:render`. Cache entries of the project's own page are committed under `corpus/ocr/` and regenerated with `pnpm corpus:ocr`. Both are generated from `corpus/page.pdf`, so they belong in `corpus/`, which is also the only folder the listing guard exempts.
- **O9 (row rule):** a listing row is a line with at least two tokens whose first token has 1 to 5 characters, each an ASCII digit or a Digit_Like character. Digit_Like characters come from the Dialect's Confusion_Sets, so the rule needs no confusion map of its own.
- **O10 (exit codes):** the Repair_Command keeps the dispatcher's codes: 0 for an exportable page, 1 for a page that needs a person or an input that yields no usable result (undecodable image, no listing rows, cache miss), 2 for a usage error, 3 for an I/O error and 4 for an internal error.
- **O11 (no confusion-map change):** this feature changes no Dialect data. Confusions seen in the synthetic run that the map lacks (for example `$` read as `S`) are recorded in the Decisions_Log for a later tuning change.

## Glossary

- **OCR_Package**: the new `@revenant/ocr` workspace package at `packages/ocr`. Its main entry imports no `node:` module and runs in a browser; its `@revenant/ocr/node` entry holds the Node-only code.
- **Ocr_Image**: `{ bytes: Uint8Array; mediaType: 'image/png' | 'image/jpeg' | 'image/webp' }`, the encoded image given to an adapter.
- **Bbox**: `{ x0, y0, x1, y1 }` in pixels with `x0 ≤ x1` and `y0 ≤ y1`.
- **Ocr_Line**: `{ text: string; confidence: readonly number[]; bbox: Bbox | null }`. `text` holds no line break, and `confidence` has one value from 0 to 1 per UTF-16 code unit of `text`. An Ocr_Line is structurally a `RawLine` of `@revenant/repair`.
- **Ocr_Page**: `{ adapter: string; lines: readonly Ocr_Line[]; rotationRadians: number }`, the lines of one image in reading order (top to bottom), with the id of the adapter that produced them and the skew correction applied (0 when none).
- **Recognize_Options**: the JSON-serialisable per-call options of `recognize`: an optional `dpi` (an integer from 70 to 1200).
- **Adapter_Identity**: `{ id: string; config: JSON value }`, an adapter's id and its JSON-serialisable configuration. It holds no secret.
- **Ocr_Adapter**: an object with an Adapter_Identity, a `provenance()` record of version strings, and `recognize(image, options)` returning a `Promise` of an Ocr_Page.
- **Tesseract_Adapter**: the Ocr_Adapter with id `tesseract`, built on `tesseract.js`.
- **Model_Files**: the files Tesseract needs: the tesseract.js worker script, the `tesseract.js-core` LSTM builds and `4.0.0_best_int/eng.traineddata.gz` from `@tesseract.js-data/eng`.
- **Browser_Assets**: the list of Model_Files, with their package paths and the same-origin target paths under the hosted app's asset base, that the `apps` spec copies into the build.
- **MVP_Charset**: ASCII `$20`–`$5F`, as exported by `@revenant/core`.
- **Vision_Adapter**: the Ocr_Adapter with id `vision`, which sends the image to an OpenAI-compatible chat-completions endpoint.
- **Vision_Prompt**: the fixed instruction text the Vision_Adapter sends, asking for a verbatim transcription with one printed line per output line.
- **Key_Store**: the OCR_Package helper that holds a vision API key in memory and writes it to a given `Storage` only when the person opts in.
- **Cache_Key**: the lowercase hex SHA-256 defined in Requirement 9.1.
- **Cache_Entry**: the JSON record stored under a Cache_Key: schema version, the key, the Adapter_Identity, the Recognize_Options, the image's SHA-256, byte length and media type, the adapter's provenance, and the Ocr_Page.
- **Cache_Store**: `{ get(key): Promise<string | undefined>; put(key, json): Promise<void> }`. The memory store is in the main entry; the file store, one `<key>.json` file per entry in a directory, is in the Node entry.
- **Cached_Adapter**: the Ocr_Adapter that answers from a Cache_Store and, on a miss, from an optional inner Ocr_Adapter.
- **Sample_Manifest**: `corpus/ocr/sample.json`, which names the image of the hosted demo's bundled sample, its label (`synthetic` or `photo`) and its Cache_Key.
- **Raster**: `{ width; height; data: Uint8ClampedArray }`, RGBA pixels with 4 bytes per pixel.
- **Image_Codec**: `{ decode(image): Promise<Raster>; encodePng(raster): Promise<Uint8Array> }`, injected wherever pixels are needed.
- **Node_Codec**: the Image_Codec in `@revenant/ocr/node`, built on `@napi-rs/canvas`.
- **Digit_Like**: a character `c` for which the Dialect's Confusion_Sets entry for `c`, or for `c` in uppercase, contains an ASCII digit.
- **Row_Selector**: the OCR_Package function `selectRows(page, dialect)`.
- **Listing_Row**: an Ocr_Line that the Row_Selector keeps (Requirement 3.1).
- **Dialect**: a `DialectPlugin` from `@revenant/core`, such as `computeC64Proofreader2` from `@revenant/dialects`. **Confusion_Sets** is its `confusionSets` record.
- **Repair_Engine**: `@revenant/repair`, with `repairPage`, `formatRawLine` and the `PageRepair` type.
- **Truth_Lines**: the `lines` of `corpus/truth.json` (`lineNo`, `text`, `code`, `page`, `row`).
- **Row_String**: for an Ocr_Line, its `text` trimmed at both ends with the last run of whitespace replaced by one space; for a truth line or a repair candidate, `formatRawLine` of it.
- **Accuracy_Report**: the result of `compareWithTruth`, defined in Requirement 14.
- **Synthetic_Render**: `corpus/synthetic/page-1.png`, page 1 of `corpus/page.pdf` rendered at 300 DPI. It is not a photo.
- **Render_Tool**: the new private workspace package `@revenant/corpus-images` at `tools/corpus-images`, run by `pnpm corpus:render` and `pnpm corpus:ocr`.
- **Photo_App**: the new `apps/photo-to-playable` workspace package, `@revenant/photo-to-playable`. In this feature it holds only the Repair_Command.
- **Repair_Command**: `pnpm revenant repair <image> --dialect <id> [--adapter tesseract|cached|vision] [--json <out>] [--cache <dir>]`.
- **CLI_Dispatcher**: `apps/cli` (`COMMANDS` in `apps/cli/src/dispatch.ts`).
- **OCR_Project**: the Vitest project `ocr` in `packages/ocr/vitest.config.ts`, which runs `test/ocr/**/*.test.ts`: the tests that run real Tesseract or the Node_Codec.
- **Decisions_Log**: `docs/decisions.md`. **Evidence_Log**: `docs/kiro-log.md`. **Human_Todo**: `docs/HUMAN_TODO.md`. **Licence_Report**: `node tools/license-report/report.mjs`, whose output is `docs/licenses.md`'s table.

## Requirements

### Requirement 1: Package and wiring

**User Story:** As a developer, I want the OCR code in its own workspace package, so that it is linted, type-checked and tested with the rest of the project and its main entry can run in a browser.

#### Acceptance Criteria

1. THE OCR_Package SHALL exist at `packages/ocr` with a `package.json` named `@revenant/ocr`, private, `"type": "module"`, `exports` entries `"."` → `./src/index.ts` and `"./node"` → `./src/node/index.ts`, `test` and `typecheck` scripts, the dependencies `@revenant/core`, `@revenant/repair`, `tesseract.js`, `@tesseract.js-data/eng` and `@napi-rs/canvas`, and the dev dependencies `@revenant/dialects`, `@revenant/typesetter`, `vitest`, `fast-check`, `typescript` and `@types/node`.
2. THE OCR_Package SHALL provide a `tsconfig.json` extending `../../tsconfig.base.json` with `strict`, `allowImportingTsExtensions` and `erasableSyntaxOnly`, and SHALL write every relative import in `src/` with an explicit `.ts` extension.
3. THE OCR_Package SHALL provide a Vitest configuration with a `unit` project and the OCR_Project, both running once without watch mode.
4. THE files under `packages/ocr/src/` outside `src/node/` SHALL import no `node:` module, no `@napi-rs/canvas` and nothing under `src/node/`.
5. THE Photo_App SHALL exist at `apps/photo-to-playable` with a `package.json` named `@revenant/photo-to-playable`, private, `"type": "module"`, an `exports` entry `"./cli"` → `./src/cli/repair.ts`, `test` and `typecheck` scripts, and the same `tsconfig.json` settings as the OCR_Package.
6. WHEN a developer runs `pnpm test`, `pnpm typecheck`, `pnpm lint` or `pnpm guard:listings` from the repository root, THE workspace SHALL include the OCR_Package, the Photo_App and the Render_Tool and exit 0 when every check passes, leaving `pnpm-workspace.yaml` unchanged.

### Requirement 2: Adapter contract

**User Story:** As the developer of App A, I want one adapter interface whose output feeds the repair engine directly, so that I can swap OCR engines without touching repair code.

#### Acceptance Criteria

1. THE OCR_Package SHALL export the types `OcrImage`, `OcrLine`, `OcrPage`, `Bbox`, `RecognizeOptions`, `AdapterIdentity` and `OcrAdapter` as defined in the Glossary.
2. THE `OcrLine` type SHALL be assignable to the Repair_Engine's `RawLine` type, checked by a type-level test.
3. WHEN an Ocr_Adapter's `recognize` resolves, THE Ocr_Page SHALL hold lines in which `confidence.length` equals `text.length`, every confidence value is a finite number from 0 to 1, `text` holds no `\n` or `\r`, and every non-null Bbox has `x0 ≤ x1` and `y0 ≤ y1`.
4. WHEN an Ocr_Adapter's `recognize` resolves with lines that all have a Bbox, THE lines SHALL be in reading order: each line's `y0` is at least the previous line's `y0`.
5. THE OCR_Package SHALL export `checkOcrPage(page)`, which returns the list of contract violations of Requirement 2.3 and 2.4 (empty for a conforming page).
6. IF an adapter fails, THEN THE OCR_Package SHALL reject with an `OcrAdapterError` whose `kind` is one of `config`, `decode`, `engine`, `http`, `response` or `cache-miss`.
7. THE OCR_Package SHALL export `sniffMediaType(bytes)`, which returns `image/png`, `image/jpeg` or `image/webp` from the file signature, or `null` for any other bytes.

### Requirement 3: Row selection

**User Story:** As a user, I want the page header, footer and stray marks left out before repair, so that only listing lines are checked.

#### Acceptance Criteria

1. WHEN `selectRows(page, dialect)` is called, THE Row_Selector SHALL keep exactly the Ocr_Lines whose text, split on whitespace after trimming, has at least two tokens and whose first token has 1 to 5 characters, each an ASCII digit or Digit_Like.
2. THE Row_Selector SHALL return the kept lines unchanged and in their page order, and SHALL return each dropped line's index with the reason `blank`, `one-token` or `no-line-number`.
3. THE Row_Selector SHALL take Digit_Like characters only from the Dialect's Confusion_Sets.
4. WHEN the Row_Selector is applied to an Ocr_Page of the typeset corpus page whose lines equal the page's header, Row lines and footer, THE Row_Selector SHALL keep exactly the Row lines.

### Requirement 4: Tesseract adapter, offline by construction

**User Story:** As a user of the hosted demo, I want OCR to run without contacting any server, so that my photo stays on my device.

#### Acceptance Criteria

1. THE Tesseract_Adapter SHALL create its worker with an explicit `langPath`, `cacheMethod: 'none'` and `gzip: true`, the LSTM engine (OEM 1) and the language `eng`.
2. THE `@revenant/ocr/node` entry SHALL export `nodeTesseractPaths()`, which returns a `langPath` that is a local filesystem directory holding `eng.traineddata.gz` from `@tesseract.js-data/eng`'s `4.0.0_best_int` folder, resolved through Node module resolution.
3. THE OCR_Package SHALL export `browserTesseractPaths(assetBase)`, which, for an `assetBase` that starts with `/` and not `//`, returns a `workerPath`, a `corePath` and a `langPath` that all start with `assetBase`, and SHALL export the Browser_Assets list naming the source file in its npm package and the target path for each.
4. IF `browserTesseractPaths` receives an `assetBase` that does not start with `/` or that starts with `//`, THEN THE OCR_Package SHALL throw an `OcrAdapterError` of kind `config`.
5. THE OCR_Package SHALL export `tesseractModelAvailable()` from `@revenant/ocr/node`, returning true exactly when the Model_Files resolve on disk, so that tests can skip with a reason when they are absent.
6. THE Tesseract_Adapter SHALL report in `provenance()` the installed versions of `tesseract.js`, `tesseract.js-core` and `@tesseract.js-data/eng`, and the model folder name.

### Requirement 5: Tesseract adapter, recognition settings and result conversion

**User Story:** As a user, I want Tesseract tuned for a monospaced listing page, so that spacing and characters survive for the checksum.

#### Acceptance Criteria

1. THE Tesseract_Adapter SHALL set by default `tessedit_pageseg_mode` to 6 (a single uniform block), `tessedit_char_whitelist` to every MVP_Charset character, `preserve_interword_spaces` to `1` and the `rotateAuto` recognize option to true, and SHALL include these settings in its Adapter_Identity `config`.
2. WHERE Recognize_Options has a `dpi`, THE Tesseract_Adapter SHALL set `user_defined_dpi` to that value.
3. WHERE an Image_Codec is supplied and Recognize_Options has no `dpi`, THE Tesseract_Adapter SHALL set `user_defined_dpi` to the image height in pixels divided by 11.69 (the A4 height in inches), rounded and clamped to 70–1200.
4. THE Tesseract_Adapter SHALL request the `blocks` output and convert it with the exported pure function `fromTesseractPage(data)`, taking lines in block, paragraph and line order.
5. THE `fromTesseractPage` function SHALL set each Ocr_Line's `text` to the Tesseract line text without its trailing line break, its `bbox` to the line's bbox, and the page's `rotationRadians` to the rotation Tesseract applied (0 when none).
6. WHEN the number of word symbols in a Tesseract line equals the number of non-whitespace characters of its text, THE `fromTesseractPage` function SHALL give each non-whitespace character its symbol's confidence divided by 100 and clamped to 0–1, in order, and SHALL give each whitespace character the lower confidence of the nearest non-whitespace characters on either side (the one that exists when only one does).
7. WHEN the symbol count differs from the non-whitespace character count, THE `fromTesseractPage` function SHALL give every character the line confidence divided by 100 and clamped to 0–1.
8. THE `fromTesseractPage` function SHALL drop Tesseract lines whose text is empty after removing the trailing line break, and SHALL read no alternative-character (`choices`) data.
9. WHEN the Tesseract_Adapter is no longer needed, THE caller SHALL be able to call `close()`, which terminates the worker; `recognize` after `close` SHALL reject with an `OcrAdapterError` of kind `config`.

### Requirement 6: Image preparation

**User Story:** As a user photographing a page with a phone, I want rotation metadata and skew handled, so that a sideways or slightly tilted photo still reads.

#### Acceptance Criteria

1. WHERE an Image_Codec is supplied, THE Tesseract_Adapter SHALL decode the Ocr_Image to a Raster in its EXIF orientation, convert the Raster to grayscale, apply the Otsu threshold when the `binarize` config option is true (default false), encode the result as PNG and pass the PNG to Tesseract.
2. WHERE no Image_Codec is supplied, THE Tesseract_Adapter SHALL pass the Ocr_Image bytes to Tesseract unchanged.
3. THE OCR_Package SHALL export the pure functions `grayscale(raster)`, `otsuThreshold(raster)`, `binarize(raster, threshold)`, `jpegOrientation(bytes)` and `applyOrientation(raster, orientation)`.
4. THE `grayscale` function SHALL set R, G and B of every pixel to `round(0.299 R + 0.587 G + 0.114 B)`, keep alpha, and keep the width and height.
5. THE `binarize` function SHALL set every pixel whose gray value is at most the threshold to 0 and every other pixel to 255.
6. THE `jpegOrientation` function SHALL return the EXIF orientation (1 to 8) of a JPEG, and 1 for a JPEG without one or for any other bytes.
7. WHEN the Node_Codec decodes a JPEG whose EXIF orientation is 6, THE Node_Codec SHALL return a Raster whose width and height are the stored image's height and width.
8. IF the Image_Codec cannot decode the image, THEN THE Tesseract_Adapter SHALL reject with an `OcrAdapterError` of kind `decode`.

### Requirement 7: Vision adapter

**User Story:** As a user with my own API key, I want to try a vision model on a hard page, knowing exactly when my image leaves the device.

#### Acceptance Criteria

1. THE OCR_Package SHALL export `createVisionAdapter({ enabled, apiKey, model, baseUrl?, detail?, fetch })`, with `fetch` injected and `baseUrl` defaulting to `https://api.openai.com/v1`.
2. IF `enabled` is not `true`, `apiKey` is empty or `model` is empty, THEN `createVisionAdapter` SHALL throw an `OcrAdapterError` of kind `config` without calling `fetch`.
3. WHEN the Vision_Adapter's `recognize` is called, THE Vision_Adapter SHALL make exactly one `POST` to `<baseUrl>/chat/completions` with the headers `Authorization: Bearer <apiKey>` and `Content-Type: application/json`, and a body holding `model` and two messages: a `system` message with the Vision_Prompt and a `user` message whose content is a `text` part and an `image_url` part with `url` set to a `data:<mediaType>;base64,<bytes>` URL and `detail` set to the configured value (default `high`).
4. THE Vision_Prompt SHALL ask for the printed text exactly as printed, one printed line per output line, top to bottom, with spaces as printed, and with no corrections, no added or removed lines, and no commentary.
5. WHEN the response is a 2xx with a string `choices[0].message.content`, THE Vision_Adapter SHALL remove one enclosing Markdown code fence if present, split the content on line breaks, drop lines that are empty after trimming, and return one Ocr_Line per remaining line with the line's characters unchanged (a trailing `\r` removed), every confidence 0.5 and `bbox` null.
6. IF the response status is not 2xx, THEN THE Vision_Adapter SHALL reject with an `OcrAdapterError` of kind `http` carrying the status; IF the body has no string `choices[0].message.content`, THEN it SHALL reject with kind `response`.
7. THE Vision_Adapter SHALL keep `apiKey` out of its Adapter_Identity, its provenance, every error message and every Cache_Entry.
8. THE Vision_Adapter's Adapter_Identity `config` SHALL hold the model, the base URL, the detail value and a Vision_Prompt version string.

### Requirement 8: API key storage

**User Story:** As a user of the hosted app, I want my key kept in memory unless I ask for it to be remembered, so that it does not linger on a shared computer.

#### Acceptance Criteria

1. THE OCR_Package SHALL export `createKeyStore({ storage?, storageKey? })` with `get()`, `set(key, { remember })` and `clear()`.
2. WHEN `set` is called with `remember` false, THE Key_Store SHALL hold the key in memory only and SHALL remove any key it previously wrote to `storage`.
3. WHEN `set` is called with `remember` true and a `storage` is given, THE Key_Store SHALL also write the key to `storage` under `storageKey` (default `revenant.visionKey`).
4. WHEN a Key_Store is created with a `storage` that holds a key under `storageKey`, THE Key_Store's `get()` SHALL return that key.
5. WHEN `clear()` is called, THE Key_Store SHALL forget the in-memory key and remove the key from `storage`.

### Requirement 9: Cache key and cache entries

**User Story:** As the maintainer of the hosted demo, I want cached OCR results that are found again exactly when the image, the adapter and the options are the same, so that the bundled sample loads instantly and stays honest.

#### Acceptance Criteria

1. THE OCR_Package SHALL export `cacheKey(image, identity, options)`, resolving to the lowercase hex SHA-256 of the UTF-8 bytes of `canonicalJson({ v: 1, adapter: identity.id, config: identity.config, options, image: <hex SHA-256 of image.bytes> })`, computed with Web Crypto (`crypto.subtle`).
2. THE OCR_Package SHALL export `canonicalJson(value)`, which writes object keys in ascending UTF-16 code-unit order at every level, omits properties whose value is `undefined`, and otherwise matches `JSON.stringify`.
3. THE OCR_Package SHALL export `serializeCacheEntry(entry)`, which returns `canonicalJson` of the entry with two-space indentation and a final line break, and `parseCacheEntry(text)`, which returns the Cache_Entry or throws an `OcrAdapterError` of kind `response` naming the first field that fails the schema or the contract of Requirement 2.3.
4. THE Cache_Entry SHALL record `schemaVersion` 1, the Cache_Key, the Adapter_Identity, the Recognize_Options, the image's SHA-256, byte length and media type, the adapter's `provenance()` and the Ocr_Page, and SHALL hold no timestamp and no API key.

### Requirement 10: Cached adapter

**User Story:** As a developer, I want a cache that wraps any adapter, so that repeat runs and the hosted sample need no OCR engine.

#### Acceptance Criteria

1. THE OCR_Package SHALL export `createCachedAdapter({ store, inner?, identity?, readOnly? })`, where the identity is `inner`'s Adapter_Identity when `inner` is given and the `identity` argument otherwise.
2. IF neither `inner` nor `identity` is given, THEN `createCachedAdapter` SHALL throw an `OcrAdapterError` of kind `config`.
3. WHEN `recognize` is called and the Cache_Store holds an entry for the Cache_Key whose `key` field equals the Cache_Key, THE Cached_Adapter SHALL resolve to the entry's Ocr_Page without calling `inner`.
4. WHEN `recognize` is called, the Cache_Store holds no entry for the Cache_Key and `inner` is given, THE Cached_Adapter SHALL call `inner.recognize` once and, unless `readOnly` is true, SHALL store the serialised Cache_Entry under the Cache_Key.
5. IF the Cache_Store holds no entry and no `inner` is given, THEN THE Cached_Adapter SHALL reject with an `OcrAdapterError` of kind `cache-miss` carrying the Cache_Key.
6. THE Cached_Adapter SHALL report the Adapter_Identity of the adapter it caches, so that a cached result and a fresh result have the same Cache_Key.
7. THE OCR_Package SHALL export `memoryCacheStore(entries?)`, and `@revenant/ocr/node` SHALL export `fileCacheStore(dir)`, which stores each entry as `<dir>/<key>.json` and creates `dir` on the first `put`.

### Requirement 11: Synthetic page render

**User Story:** As the project owner, I want a deterministic image of our own page, so that the OCR path can be built and measured before the real photos exist.

#### Acceptance Criteria

1. THE Render_Tool SHALL exist at `tools/corpus-images` as a private workspace package named `@revenant/corpus-images`, with `pdfjs-dist` and `@napi-rs/canvas` as dependencies and the same `tsconfig.json` settings as the OCR_Package.
2. WHEN `pnpm corpus:render` is run, THE Render_Tool SHALL render page 1 of `corpus/page.pdf` with `pdfjs-dist` onto an `@napi-rs/canvas` canvas at 300 DPI on a white background, using the standard font data shipped in `pdfjs-dist`, and write the PNG to `corpus/synthetic/page-1.png`.
3. FOR ALL runs on the same machine and the same installed versions, rendering twice SHALL produce identical PNG bytes.
4. THE Render_Tool SHALL print the output path, the pixel size, the byte length and the SHA-256 of the PNG, labelled `SYNTHETIC render of corpus/page.pdf (not a photo)`.
5. THE Synthetic_Render SHALL be committed, and every document and report that uses it SHALL label it synthetic.

### Requirement 12: Bundled sample cache and regeneration

**User Story:** As the maintainer of the hosted demo, I want the sample's OCR result committed and reproducible, so that the demo needs no key and no network, and can switch to the real photo once it exists.

#### Acceptance Criteria

1. WHEN `pnpm corpus:ocr` is run, THE Render_Tool SHALL run the Tesseract_Adapter with the Node_Codec and the default configuration, wrapped in a Cached_Adapter over `fileCacheStore('corpus/ocr')` without `readOnly`, on the Synthetic_Render, and SHALL write the Sample_Manifest naming `corpus/synthetic/page-1.png`, the label `synthetic` and the Cache_Key.
2. WHEN `corpus/photos/straight.jpg` exists, THE `pnpm corpus:ocr` run SHALL also run the same adapter on it and on `corpus/photos/skewed.jpg` and `corpus/photos/dim.jpg` where present, and SHALL write the Sample_Manifest naming `corpus/photos/straight.jpg` with the label `photo`.
3. IF `corpus/photos/straight.jpg` does not exist, THEN THE `pnpm corpus:ocr` run SHALL print that the photo is missing (human stop H2) and that the sample stays synthetic, leave the Sample_Manifest on the Synthetic_Render, and exit 0.
4. THE Sample_Manifest SHALL be canonical JSON with `schemaVersion` 1, `image`, `label`, `key`, and a `note` stating whether the sample is synthetic.
5. WHEN the unit tests run, THE OCR_Package SHALL check that the Sample_Manifest's key equals `cacheKey` of its image with the default Tesseract Adapter_Identity, and that the committed entry parses with `parseCacheEntry`, without running Tesseract.

### Requirement 13: Repair command

**User Story:** As a user at a terminal, I want to run one command on a photo and see each line verified or repaired, so that I can check a page without the UI.

#### Acceptance Criteria

1. THE Photo_App SHALL provide `runRepair(io, deps)` in `apps/photo-to-playable/src/cli/repair.ts`, and THE CLI_Dispatcher SHALL register it in `COMMANDS` under the name `repair` with the Node `RepairDeps`.
2. WHEN the Repair_Command runs, THE Repair_Command SHALL read the image, check its media type with `sniffMediaType`, build the selected adapter, call `recognize`, apply the Row_Selector, call `repairPage` with the Dialect from `findDialect`, and print one result per Listing_Row.
3. THE `--adapter` option SHALL accept `tesseract` (default; wrapped in a read-write Cached_Adapter when `--cache <dir>` is given), `cached` (a read-only Cached_Adapter over `--cache <dir>`, default `corpus/ocr`, with the default Tesseract Adapter_Identity and no inner adapter) and `vision` (wrapped in a read-write Cached_Adapter when `--cache <dir>` is given).
4. WHEN a Listing_Row is printed, THE Repair_Command SHALL show its status label (`VERIFIED`, `AMBIGUOUS` or `UNRESOLVED`), its Row_String as read, and, when a chosen candidate has one or more edits, the candidate's Row_String as `after`; an `AMBIGUOUS` line SHALL show its candidate count and an `UNRESOLVED` line its reason.
5. WHEN the run finishes, THE Repair_Command SHALL print a summary with the counts per status, the number of dropped lines, the adapter id and whether the page is exportable.
6. WHERE `--json <out>` is given, THE Repair_Command SHALL write a JSON report holding `schemaVersion` 1, the image path, SHA-256 and byte length, the Adapter_Identity, the Dialect id, the dropped lines with reasons, one record per Listing_Row (index, status, before, after, candidate Row_Strings, unresolved reason) and the `PageRepair`.
7. THE Repair_Command SHALL exit 0 when `exportable` of the `PageRepair` is true, and 1 when it is false, when the image is not PNG, JPEG or WebP, when no Listing_Row is found, when decoding fails, or on a cache miss.
8. IF the arguments are invalid (no or several images, a missing or unknown `--dialect`, an unknown `--adapter`, an option without a value, an unknown option), or `--adapter vision` is given without `REVENANT_VISION_API_KEY` or `REVENANT_VISION_MODEL`, THEN THE Repair_Command SHALL print the problem and the usage to stderr and exit 2.
9. IF the image cannot be read, the cache directory cannot be read or written, or the JSON report cannot be written, THEN THE Repair_Command SHALL print the path and the system error to stderr and exit 3.
10. WHEN `--adapter vision` runs, THE Repair_Command SHALL print to stderr, before the request, that the image is being sent to the base URL host, and SHALL read the base URL from `REVENANT_VISION_BASE_URL` when set.
11. THE Repair_Command SHALL print its usage, with every option, the three environment variables and the exit codes, for `--help`, and THE CLI_Dispatcher usage SHALL list `repair`.

### Requirement 14: Accuracy comparison

**User Story:** As the project owner, I want a deterministic comparison with the truth file, so that later evaluation (`pnpm eval`, G1) has a tested metric to build on.

#### Acceptance Criteria

1. THE OCR_Package SHALL export `compareWithTruth(lines, truth, repair?)`, where `lines` are the Listing_Rows, `truth` the Truth_Lines and `repair` the optional `PageRepair` of `lines`.
2. THE `compareWithTruth` function SHALL align `lines` with `truth` in order by a minimum-cost alignment in which pairing costs the Levenshtein distance between the two Row_Strings and leaving a line unpaired costs its Row_String length, breaking ties by preferring a pair, then an unpaired OCR line, then an unpaired truth line.
3. THE Accuracy_Report SHALL give, before repair: the number of truth lines, the paired lines, the paired lines whose Row_Strings are equal (exact), the unpaired truth and OCR lines, the summed edit distance (pair distances plus unpaired lengths), the summed truth Row_String length, and the character error rate as their quotient.
4. WHERE `repair` is given, THE Accuracy_Report SHALL give, after repair, the counts of truth lines that are `VERIFIED` with the truth, `VERIFIED` with another text, `AMBIGUOUS` with the truth among the candidates, `AMBIGUOUS` without it, `UNRESOLVED`, and unpaired, and the character error rate computed with each paired line's chosen candidate Row_String, or its OCR Row_String when it has no chosen candidate.
5. THE `compareWithTruth` function SHALL be deterministic and SHALL label its report `synthetic` when the caller says the image is synthetic.
6. WHEN the synthetic accuracy test runs, THE OCR_Package SHALL compute the Accuracy_Report from the committed Cache_Entry of the Synthetic_Render, print it labelled `SYNTHETIC: not a G1 result`, and assert only that the counts add up and the rates are within their bounds.
7. WHEN the synthetic accuracy test has been run, THE Decisions_Log SHALL record the printed numbers, the Cache_Key, the command, and the OCR errors seen, labelled synthetic.

### Requirement 15: Correctness properties as tests

**User Story:** As a developer, I want the OCR guarantees checked over many generated inputs, so that the contract holds beyond hand-picked pages.

#### Acceptance Criteria

1. FOR ALL pages made of generated listing rows (line numbers possibly written with Digit_Like characters) interleaved with generated non-listing lines, `selectRows` SHALL return exactly the listing rows, unchanged and in order (row selection).
2. FOR ALL images, identities and options, `cacheKey` SHALL be equal for equal inputs and for options or configs whose object keys are given in a different order, and SHALL differ when the image bytes, the adapter id, the config or the options differ (cache key).
3. FOR ALL sequences of `recognize` calls on a Cached_Adapter over a counting inner adapter, the inner adapter SHALL be called exactly once per distinct Cache_Key and every call SHALL resolve to a page deep-equal to the inner adapter's page for that key (cache hit and miss).
4. FOR ALL valid Cache_Entries, `parseCacheEntry(serializeCacheEntry(e))` SHALL deep-equal `e`, and `serializeCacheEntry(parseCacheEntry(s))` SHALL equal `s` for every serialised entry `s` (cache round trip).
5. FOR ALL generated inputs, the pages of a fake adapter, of a Cached_Adapter over it, of the Vision_Adapter with a fake `fetch`, and of `fromTesseractPage` over generated Tesseract block data SHALL pass `checkOcrPage` (adapter contract).
6. FOR ALL adapter configurations without `enabled: true`, a key and a model for vision, building the adapter and calling `recognize` SHALL never call the injected `fetch` or `globalThis.fetch`, and a Vision_Adapter that is enabled with a key and a model SHALL call the injected `fetch` exactly once per uncached `recognize` (no network by default).
7. FOR ALL transcripts of non-empty lines without line breaks, a Vision_Adapter whose fake `fetch` returns the transcript joined by `\n` (with or without an enclosing code fence) SHALL return lines whose texts equal the transcript lines (vision transcription round trip).
8. FOR ALL Tesseract block data, `fromTesseractPage` SHALL keep line order and text, and SHALL map symbol confidences per Requirement 5.6 when the counts agree and the line confidence per Requirement 5.7 otherwise (Tesseract conversion).
9. FOR ALL truth line lists, `compareWithTruth` of their own Row_Strings with their own `repairPage` result SHALL report every line exact and `VERIFIED` with the truth and a character error rate of 0; and FOR ALL OCR line lists and truth lists, the counts SHALL add up to the number of truth lines and the error rate SHALL be at least 0, and, when no OCR line has an empty Row_String (no Listing_Row does), 0 only when every truth line is paired and exact with no unpaired OCR line (accuracy metric).
10. Each property test SHALL use `fast-check` with at least 100 runs, start with `// Feature: ocr-adapters, Property N: <statement>` followed by a `**Validates: Requirements X.Y**` line, and live in its own `packages/ocr/test/properties/pNN-*.test.ts` file.
11. THE tests that need the Model_Files or `@napi-rs/canvas` SHALL live in the OCR_Project and SHALL use `describe.skipIf` with the reason in the title when `tesseractModelAvailable()` is false or `@napi-rs/canvas` cannot be loaded.
12. THE test files SHALL each contain fewer than 10 listing-shaped lines and SHALL read larger inputs from `corpus/` or generate them in memory.

### Requirement 16: Privacy, network and legal

**User Story:** As a user, I want my photo to stay on my device unless I turn the vision option on, so that I keep control of my own magazine's page.

#### Acceptance Criteria

1. THE OCR_Package, the Photo_App and the Render_Tool SHALL make no network request at runtime or in tests, except a Vision_Adapter request made after `enabled: true` and a key are given.
2. THE Tesseract_Adapter SHALL pass no `http:` or `https:` URL to `tesseract.js` in Node, and `browserTesseractPaths` SHALL return only paths under the given same-origin `assetBase`.
3. THE files the feature commits SHALL contain no magazine listing, scan or Proofreader material; the only page images and OCR results committed SHALL be of the project's own `corpus/page.pdf`, under `corpus/`.
4. THE `docs/licenses.md` table SHALL be regenerated with the Licence_Report after the dependencies are added, and THE Decisions_Log SHALL record the licences of `tesseract.js`, `tesseract.js-core`, the eng model data (Apache-2.0 upstream, MIT on the npm package) and `@napi-rs/canvas`, each read from the installed package or the upstream licence file.

### Requirement 17: Steering, records and delivery

**User Story:** As the project owner, I want the steering files and records updated truthfully and the work committed cleanly, so that the hackathon evidence matches the repository.

#### Acceptance Criteria

1. WHEN this feature's tasks complete, THE `.kiro/steering/structure.md` file SHALL list `packages/ocr`, `apps/photo-to-playable`, `tools/corpus-images`, `corpus/synthetic/` and `corpus/ocr/` as `(exists)` with one-line descriptions, and SHALL state that `corpus/` also holds the synthetic render and the cached OCR of the project's own page.
2. WHEN this feature's tasks complete, THE `.kiro/steering/tech.md` "OCR" and "Network" sections SHALL name the tesseract.js version, the model and how it is supplied, the Node_Codec, the vision environment variables, and the root scripts `corpus:render` and `corpus:ocr`.
3. THE feature SHALL record in the Decisions_Log, with date, decision, reason and evidence: the model supply and choice, the Tesseract settings, the image preparation split, the row rule, the cache key and entry format, the vision request and confidence policy, the CLI I/O and exit codes, the Synthetic_Render facts, the licences, and the synthetic accuracy numbers.
4. THE feature SHALL append an Evidence_Log entry using the template heading `## <date> — <phase/task>` and the bullets Kiro feature used, What I asked / configured, What Kiro produced, What went wrong or surprised me, and Evidence, written from real results only.
5. THE feature SHALL make checkpoint commits at documented points, staging only named paths.
6. WHEN the last commit is made, THE feature SHALL attempt `git push origin HEAD` once, never with force.
7. IF the push is blocked or does not finish, THEN THE feature SHALL add the unpushed commit hashes to the push list in the Human_Todo without retrying.
