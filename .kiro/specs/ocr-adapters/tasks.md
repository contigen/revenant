# Implementation Plan: ocr-adapters

## Overview

Convert the `ocr-adapters` design into incremental TypeScript coding steps. Scaffold the three new workspace packages (`@revenant/ocr`, `@revenant/photo-to-playable`, `@revenant/corpus-images`) and install `tesseract.js`, `@tesseract.js-data/eng` and `@napi-rs/canvas` as ordinary npm dependencies (assumption O1). Build the browser-safe core of `@revenant/ocr` bottom-up: the contract and row selector, the cache, image preparation, the Tesseract and vision adapters, the key store and the truth comparison, each with its property test. Then add the Node entry (codec, file store, model paths), render the synthetic page and generate the committed cache and sample manifest, and add the `pnpm revenant repair` command. Finish with the synthetic accuracy record, the real-photo regeneration attempt (which stops cleanly while H2 is pending), steering and docs, checkpoint commits and one push attempt.

Property tests use `fast-check`, at least 100 runs, one property per `packages/ocr/test/properties/pNN-*.test.ts` file headed `// Feature: ocr-adapters, Property N: <statement>` and a `**Validates: Requirements X.Y**` line. They are required (no `*`) because the property evidence is a project deliverable. Example, integration and OCR_Project tests are optional (`*`). Each test file stays under 10 listing-shaped lines and builds listing-like lines in memory or reads `corpus/`, so `pnpm guard:listings` stays clean.

Environment (from `docs/decisions.md` and the design's research): Node 24.2.0, pnpm 10.34.9, `tesseract.js` 7.0.0, `tesseract.js-core` 7.0.0, `@tesseract.js-data/eng` 1.0.0 (`4.0.0_best_int`), `@napi-rs/canvas` 1.2.1, `pdfjs-dist` 6.5.438. Node-loaded code uses `.ts` relative imports and erasable syntax only. No network at runtime or in tests: the only `fetch` is in `vision.ts`, behind `enabled`, a key and a model. Legal: only the project's own `corpus/page.pdf`, its render and its OCR are committed, under `corpus/`.

## Tasks

- [ ] 1. Scaffold the workspace packages
  - [ ] 1.1 Create the `@revenant/ocr` package skeleton
    - `packages/ocr/package.json`: name `@revenant/ocr`, private, `"type": "module"`, `exports` `"."` → `./src/index.ts` and `"./node"` → `./src/node/index.ts`; dependencies `@revenant/core` and `@revenant/repair` (workspace), `tesseract.js` `^7.0.0`, `@tesseract.js-data/eng` `^1.0.0`, `@napi-rs/canvas` `^1.2.1`; dev dependencies `@revenant/dialects` and `@revenant/typesetter` (workspace), `vitest`, `fast-check`, `typescript`, `@types/node` at the versions the other packages use; scripts `test` (`vitest run`) and `typecheck` (`tsc --noEmit`)
    - `packages/ocr/tsconfig.json` extending `../../tsconfig.base.json` with `strict`, `types: ["node"]`, `allowImportingTsExtensions`, `erasableSyntaxOnly`; include `src/**/*.ts`, `test/**/*.ts`, `vitest.config.ts`
    - `packages/ocr/vitest.config.ts`: a `unit` project (`test/**/*.test.ts`, excluding `test/ocr/**`) and an `ocr` project (`test/ocr/**/*.test.ts`, `fileParallelism: false`, `testTimeout: 120_000`), node environment, no watch
    - Placeholder barrels `src/index.ts` and `src/node/index.ts` (`export {}`), filled in tasks 8.1 and 10.1
    - Run `pnpm install`; confirm pnpm lists `tesseract.js`'s `opencollective-postinstall` as an ignored build script and approve no build script (design VERIFY 4); leave `pnpm-workspace.yaml` unchanged
    - _Requirements: 1.1, 1.2, 1.3, 1.6_
  - [ ] 1.2 Create the `@revenant/photo-to-playable` package skeleton
    - `apps/photo-to-playable/package.json`: name `@revenant/photo-to-playable`, private, `"type": "module"`, `exports` `"./cli"` → `./src/cli/repair.ts`; dependencies `@revenant/ocr`, `@revenant/repair`, `@revenant/dialects` (workspace); dev dependencies `@revenant/core` (workspace), `vitest`, `typescript`, `@types/node`; scripts `test` and `typecheck`
    - `tsconfig.json` and `vitest.config.ts` as in `apps/typesetter`; placeholder `src/cli/repair.ts` (`export {}`), filled in task 12.2
    - Run `pnpm install`
    - _Requirements: 1.5, 1.6_
  - [ ] 1.3 Create the `@revenant/corpus-images` tool package skeleton
    - `tools/corpus-images/package.json`: name `@revenant/corpus-images`, private, `"type": "module"`; dependencies `@revenant/ocr` (workspace), `pdfjs-dist` `^6.5.438`, `@napi-rs/canvas` `^1.2.1`; dev dependencies `@revenant/dialects`, `vitest`, `typescript`, `@types/node`; scripts `test` and `typecheck`
    - `tsconfig.json` and `vitest.config.ts` as in `tools/listing-guard`; an empty `src/` and `test/` (files added in task 11)
    - Run `pnpm install`
    - _Requirements: 1.6, 11.1_
  - [ ]\* 1.4 Write the wiring and source-scan tests
    - `packages/ocr/test/source-scan.test.ts`: no file under `packages/ocr/src` outside `src/node/` imports `node:`, `@napi-rs/canvas` or `./node/`; in `packages/ocr/src`, `apps/photo-to-playable/src` and `tools/corpus-images/src`, the strings `fetch(`, `http://` and `https://` occur only in `src/vision.ts`, the `DEFAULT_VISION_BASE_URL` constant and comments
    - _Requirements: 1.4, 16.1, 16.2_

- [ ] 2. Implement the adapter contract and row selection
  - [ ] 2.1 Implement `types.ts`
    - `packages/ocr/src/types.ts`: `Bbox`, `OcrMediaType`, `OcrImage`, `OcrLine`, `OcrPage`, `RecognizeOptions`, `JsonValue`, `AdapterIdentity`, `OcrAdapter`, `OcrErrorKind`, `OcrAdapterError` (fields assigned in the constructor body), `checkOcrPage`, `sniffMediaType` (PNG, JPEG, WebP signatures), `validateRecognizeOptions` (`dpi` an integer from 70 to 1200)
    - Add `packages/ocr/test/types.test-d.ts` (checked by `tsc`): an `OcrLine` is assignable to `RawLine` from `@revenant/repair`
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_
  - [ ] 2.2 Write the shared test generators and fakes
    - `packages/ocr/test/arbitraries.ts`: valid `OcrLine`/`OcrPage` (confidence per UTF-16 unit, optional bboxes in increasing `y0`), listing rows with Digit_Like line numbers and non-listing lines (blank, one token, bad first token), Tesseract-like block data (structural, with matching and mismatched symbol counts, empty lines, out-of-range confidences, junk `choices`), vision transcripts, JSON configs and options, valid `CacheEntry` values, truthful lines (`lintOk` text, the Dialect's checksum)
    - `packages/ocr/test/helpers/fakes.ts`: a fake adapter (page per image hash), a counting adapter, a `fetch` spy that records calls and a `globalThis.fetch` guard that throws during a test
    - _Requirements: 15.10, 15.12_
  - [ ] 2.3 Implement `rows.ts`
    - `packages/ocr/src/rows.ts`: `DropReason`, `RowSelection`, `digitLikeSet(dialect)` (one-code-unit Confusion_Sets keys whose members include a digit, plus the lowercase form of uppercase letter keys) and `selectRows(page, dialect)` per the design rule; kept lines are the same objects in order
    - _Requirements: 3.1, 3.2, 3.3_
  - [ ] 2.4 Write the row-selection property
    - `packages/ocr/test/properties/p01-row-selection.test.ts`
    - **Property 1: Row selection keeps exactly the listing rows**
    - **Validates: Requirements 3.1, 3.2, 15.1**
  - [ ]\* 2.5 Write contract and row-selection example tests
    - `packages/ocr/test/types.test.ts`: one page per `checkOcrPage` violation; `sniffMediaType` on PNG, JPEG, WebP, truncated and other bytes; `validateRecognizeOptions` bounds
    - `packages/ocr/test/rows.test.ts`: the corpus page built from `@revenant/typesetter`'s `pageText` over `corpus/truth.json` keeps exactly the 32 rows (header and footer dropped); `l0`, `IO` and `S0` line numbers kept; a stub dialect with no confusion sets drops `l0`
    - _Requirements: 2.5, 2.7, 3.3, 3.4_

- [ ] 3. Implement the cache
  - [ ] 3.1 Implement `cache.ts`
    - `packages/ocr/src/cache.ts`: `canonicalJson(value, indent?)`, `sha256Hex` (Web Crypto), `cacheKey(image, identity, options)`, `CacheEntry`, `serializeCacheEntry`, `parseCacheEntry` (schema check naming the first bad field, then `checkOcrPage`), `CacheStore`, `memoryCacheStore(entries?)`, `createCachedAdapter({ store, inner?, identity?, readOnly? })` with the key check on hits, bad entries treated as misses, `cache-miss` without inner, `lastHit`, and `provenance()` per the design
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_
  - [ ] 3.2 Write the cache-key property
    - `packages/ocr/test/properties/p02-cache-key.test.ts`
    - **Property 2: Cache key is deterministic, order-blind and input-sensitive**
    - **Validates: Requirements 9.1, 9.2, 15.2**
  - [ ] 3.3 Write the cache hit/miss property
    - `packages/ocr/test/properties/p03-cache-hit-miss.test.ts`
    - **Property 3: Cached adapter calls the inner adapter once per distinct key**
    - **Validates: Requirements 10.3, 10.4, 10.6, 15.3**
  - [ ] 3.4 Write the cache round-trip property
    - `packages/ocr/test/properties/p04-cache-roundtrip.test.ts`
    - **Property 4: Cache entry round trip**
    - **Validates: Requirements 9.2, 9.3, 15.4**
  - [ ]\* 3.5 Write cache example tests
    - `packages/ocr/test/cache.test.ts`: one key checked against an independent `node:crypto` SHA-256 of the canonical JSON computed in the test; `parseCacheEntry` errors (wrong `schemaVersion`, missing `page`, confidence length mismatch); a stored entry whose `key` differs is a miss; `readOnly` never writes; `createCachedAdapter({ store })` throws `config`; a miss without inner rejects `cache-miss` with the key; entries contain no timestamp field
    - _Requirements: 9.1, 9.3, 9.4, 10.2, 10.5_

- [ ] 4. Implement image preparation
  - [ ] 4.1 Implement `image.ts`
    - `packages/ocr/src/image.ts`: `Raster`, `ImageCodec`, `grayscale` (BT.601 integer luma, alpha kept), `otsuThreshold` (256-bin, lowest threshold on ties), `binarize`, `jpegOrientation` (walk JPEG segments to APP1 `Exif`, read tag 0x0112 in either byte order; 1 otherwise), `applyOrientation` (EXIF 1–8), `estimateDpi` (`round(height / 11.69)` clamped to 70–1200); all pure
    - _Requirements: 5.3, 6.3, 6.4, 6.5, 6.6_
  - [ ]\* 4.2 Write image example tests
    - `packages/ocr/test/image.test.ts`: grayscale of known pixels; Otsu on a bimodal raster lies between the modes; binarize output is only 0 and 255; `jpegOrientation` on crafted headers for 1–8 in both byte orders, a JPEG without Exif and non-JPEG bytes; `applyOrientation` dimensions for 5–8 and an orientation followed by its inverse giving the original; `estimateDpi` at 3508, 10 and 100,000 pixels
    - _Requirements: 6.4, 6.5, 6.6, 5.3_

- [ ] 5. Implement the Tesseract adapter
  - [ ] 5.1 Implement `tesseract.ts`
    - `packages/ocr/src/tesseract.ts`: `MVP_WHITELIST` (from `MVP_CHARSET_MIN`/`MAX`), `TesseractConfig`, `DEFAULT_TESSERACT_CONFIG`, `tesseractIdentity`, `TesseractPaths`, `browserTesseractPaths(assetBase, versions)` (rejects non-same-origin bases), `BROWSER_ASSETS` (worker, the three LSTM core builds, the eng model, the licence files), `TesseractWorkerLike`, `CreateWorkerLike`, `createTesseractAdapter` (lazy worker with `langPath`, `cacheMethod: 'none'`, `gzip: true`, OEM 1, silent logger; PSM 6, whitelist, `preserve_interword_spaces`; serialised calls; per-call `user_defined_dpi`; codec pipeline `decode` → `grayscale` → optional `binarize` → `encodePng`; error kinds `decode`/`engine`/`config`; `close()`), and `fromTesseractPage` per Req 5.4–5.8
    - Default `createWorker` is `tesseract.js`'s; check that the named import type-checks under TypeScript 7 and fall back to a default import if not (design VERIFY 2)
    - _Requirements: 4.1, 4.3, 4.4, 4.6, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 6.1, 6.2, 6.8_
  - [ ] 5.2 Write the Tesseract-conversion property
    - `packages/ocr/test/properties/p08-tesseract-conversion.test.ts`
    - **Property 8: Tesseract conversion follows the reference mapping**
    - **Validates: Requirements 5.4, 5.5, 5.6, 5.7, 5.8, 15.8**
  - [ ]\* 5.3 Write Tesseract adapter example tests
    - `packages/ocr/test/tesseract.test.ts` with a fake `createWorker`: worker options (`langPath`, `cacheMethod: 'none'`, `gzip`, OEM 1, no `http(s):` value), parameters, `rotateAuto`, `user_defined_dpi` from options and from `estimateDpi`, the codec call order and the PNG handed to the worker, bytes unchanged without a codec, `decode` and `engine` error kinds, `close()` then `recognize` rejects `config`; `browserTesseractPaths` for `/`, `/assets` and `/a/b/` and rejection of `https://x`, `//cdn`, `rel` and `''`; every `BROWSER_ASSETS` source resolves under `node_modules`
    - _Requirements: 4.1, 4.3, 4.4, 5.1, 5.2, 5.3, 5.9, 6.1, 6.2, 6.8, 16.2_

- [ ] 6. Implement the vision adapter and the key store
  - [ ] 6.1 Implement `vision.ts`
    - `packages/ocr/src/vision.ts`: `VISION_PROMPT` (the design's text), `VISION_PROMPT_VERSION = 'v1'`, `DEFAULT_VISION_BASE_URL`, `VisionDetail`, `FetchLike`, `createVisionAdapter` (throws `config` unless `enabled === true` with a key and a model; one `POST` to `<baseUrl>/chat/completions` with the design's body, chunked `btoa` data URL, `detail` default `high`; `http`/`response` errors with the key masked and the excerpt capped at 200 characters; identity `{ id: 'vision', config: { model, baseUrl, detail, prompt } }`), `parseTranscript` (one enclosing fence removed, split on line breaks, trailing `\r` removed, blank lines dropped, confidence 0.5, `bbox` null)
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8_
  - [ ] 6.2 Implement `keystore.ts`
    - `packages/ocr/src/keystore.ts`: `StorageLike`, `KeyStore`, `createKeyStore({ storage?, storageKey? })` with memory-only by default, write on `remember: true`, removal on `remember: false` and on `clear()`, and the stored key read at creation
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_
  - [ ] 6.3 Write the vision round-trip property
    - `packages/ocr/test/properties/p07-vision-roundtrip.test.ts`
    - **Property 7: Vision transcription round trip**
    - **Validates: Requirements 7.5, 15.7**
  - [ ]\* 6.4 Write vision and key-store example tests
    - `packages/ocr/test/vision.test.ts`: the exact request (URL with and without a trailing `/` on `baseUrl`, headers, body shape, data URL prefix per media type, `detail`); the prompt holds the required instructions; a 401 rejects `http` with the status; a body without `choices` rejects `response`; a key that also appears in the response body is absent from the identity, provenance, error messages and a Cache_Entry made through a Cached_Adapter
    - `packages/ocr/test/keystore.test.ts`: every transition of Req 8 with a fake `StorageLike`
    - _Requirements: 7.3, 7.4, 7.6, 7.7, 7.8, 8.2, 8.3, 8.4, 8.5_

- [ ] 7. Implement the truth comparison
  - [ ] 7.1 Implement `accuracy.ts`
    - `packages/ocr/src/accuracy.ts`: `TruthLine`, `rowString`, `levenshtein`, `AccuracyReport`, `compareWithTruth(lines, truth, repair?, label?)` with the minimum-cost alignment and tie order of Req 14.2, the before counts and CER, and the after categories and CER of Req 14.4 (chosen candidate Row_String, else the OCR Row_String)
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5_
  - [ ] 7.2 Write the accuracy-metric property
    - `packages/ocr/test/properties/p09-accuracy-metric.test.ts` (uses `repairPage` and `computeC64Proofreader2`)
    - **Property 9: Accuracy metric identity and bounds**
    - **Validates: Requirements 14.2, 14.3, 14.4, 15.9**
  - [ ]\* 7.3 Write accuracy example tests
    - `packages/ocr/test/accuracy.test.ts`: a single substituted character gives CER 1/length and 0 exact; a dropped OCR line leaves one unpaired truth line and the rest paired; an extra OCR line is unpaired; empty truth; the label is carried through
    - _Requirements: 14.2, 14.3, 14.5_

- [ ] 8. Wire the barrel and the cross-adapter properties
  - [ ] 8.1 Fill the `@revenant/ocr` barrel
    - `packages/ocr/src/index.ts`: re-export the public names of `types.ts`, `rows.ts`, `image.ts`, `tesseract.ts`, `vision.ts`, `keystore.ts`, `cache.ts` and `accuracy.ts` explicitly, each with a `.ts` path
    - _Requirements: 2.1, 1.4_
  - [ ] 8.2 Write the adapter-contract property
    - `packages/ocr/test/properties/p05-adapter-contract.test.ts` (fake, cached over fake on first and second call, vision with fake `fetch`, `fromTesseractPage`)
    - **Property 5: Every adapter's output meets the page contract**
    - **Validates: Requirements 2.3, 2.4, 5.6, 5.7, 7.5, 15.5**
  - [ ] 8.3 Write the no-network property
    - `packages/ocr/test/properties/p06-no-network.test.ts` (fake worker for Tesseract; `globalThis.fetch` guard installed for each run and restored afterwards)
    - **Property 6: No network unless vision is enabled with a key and a model**
    - **Validates: Requirements 7.2, 7.3, 16.1, 15.6**

- [ ] 9. Checkpoint: browser-safe OCR core complete
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root; all exit 0
  - Commit with `git add packages/ocr apps/photo-to-playable tools/corpus-images pnpm-lock.yaml .kiro/specs/ocr-adapters` and message `feat(ocr): adapter contract, row selection, cache, tesseract and vision adapters, accuracy`

- [ ] 10. Implement the Node entry
  - [ ] 10.1 Implement `src/node/index.ts`
    - `packages/ocr/src/node/index.ts`: `nodeCodec()` (dynamic import of `@napi-rs/canvas`; `loadImage` → canvas → `getImageData` → `Raster`; `encodePng` via the canvas; orientation: probe whether `loadImage` applies EXIF orientation 6 with an in-memory JPEG and apply `applyOrientation(jpegOrientation(bytes))` only if it does not, recording the finding for task 15.3, design VERIFY 1), `canvasAvailable()`, `nodeTesseractPaths()` (`createRequire(import.meta.url)` resolution of `@tesseract.js-data/eng/package.json` → `4.0.0_best_int`, versions from the installed `package.json` files), `tesseractModelAvailable()`, `fileCacheStore(dir)` (`<dir>/<key>.json`, `mkdir -p` on put, `ENOENT` → `undefined`), `installedVersion(pkg)`
    - _Requirements: 4.2, 4.5, 4.6, 6.7, 10.7_
  - [ ]\* 10.2 Write the OCR_Project tests
    - `packages/ocr/test/ocr/setup-network-guard.ts` (patches `globalThis.fetch`, `net.Socket.prototype.connect` and `dns.lookup` to throw; check whether a `--import` preload reaches tesseract.js's worker thread and use it if so, design VERIFY 3), registered as the `ocr` project's setup file
    - `node-codec.test.ts` (Synthetic_Render decodes to 2480 × 3508 once task 11.1 has produced it, skipped with a reason before that; an in-memory JPEG with an orientation-6 Exif segment spliced in decodes with swapped dimensions), `file-store.test.ts` (temporary directory round trip, missing key → `undefined`), `tesseract.real.test.ts` (offline recognition of the Synthetic_Render with the default config: the page passes `checkOcrPage`, `selectRows` keeps at least one row, `nodeTesseractPaths().langPath` is a filesystem path; no accuracy asserted); each `describe.skipIf(!tesseractModelAvailable() || !canvas)` with the reason in the title
    - _Requirements: 4.2, 4.5, 6.7, 10.7, 15.11, 16.2_

- [ ] 11. Render the synthetic page and generate the corpus cache
  - [ ] 11.1 Implement the synthetic render
    - `tools/corpus-images/src/render.ts`: `renderPdfPage(pdf, { page, dpi })` with `pdfjs-dist/legacy/build/pdf.mjs`, `standardFontDataUrl` set to the installed `pdfjs-dist/standard_fonts/`, `useSystemFonts: false`, `disableFontFace: true`, `isEvalSupported: false`, a white fill, `@napi-rs/canvas`
    - `tools/corpus-images/src/render-cli.ts`: write `corpus/synthetic/page-1.png` at 300 DPI and print the path, size, byte length and SHA-256 labelled `SYNTHETIC render of corpus/page.pdf (not a photo)`
    - Root `package.json`: add the `corpus:render` script; run `pnpm corpus:render` and keep its printed output for task 15.3
    - _Requirements: 11.2, 11.4, 11.5_
  - [ ] 11.2 Implement the corpus OCR regeneration
    - `tools/corpus-images/src/ocr.ts`: `regenerateCorpusOcr(deps)` with injected file existence/read/write, adapter factory and output: run the default Tesseract_Adapter with the Node_Codec, wrapped in a Cached_Adapter over `fileCacheStore('corpus/ocr')`, on the Synthetic_Render, then on `corpus/photos/straight.jpg`, `skewed.jpg` and `dim.jpg` where present; write `corpus/ocr/sample.json` (canonical JSON: `schemaVersion`, `image`, `label`, `key`, `note`) naming the photo when `straight.jpg` exists and the Synthetic_Render otherwise; when `straight.jpg` is absent, print that the photo is missing (H2) and the sample stays synthetic, and exit 0
    - `tools/corpus-images/src/ocr-cli.ts` and the root `corpus:ocr` script; run `pnpm corpus:ocr` to create the first `corpus/ocr/<key>.json` and `corpus/ocr/sample.json`
    - _Requirements: 12.1, 12.2, 12.3, 12.4_
  - [ ]\* 11.3 Write the tool tests
    - `tools/corpus-images/test/render.test.ts` (skips without canvas): two renders of `corpus/page.pdf` give identical bytes, a PNG signature and 2480 × 3508
    - `tools/corpus-images/test/ocr.test.ts` with injected deps and a fake adapter: photo absent → H2 message, synthetic manifest, exit 0; photo present → manifest label `photo` and an entry per photo
    - _Requirements: 11.3, 12.2, 12.3_
  - [ ]\* 11.4 Write the sample-consistency test
    - `packages/ocr/test/sample.test.ts` (unit project, no Tesseract): `corpus/ocr/sample.json`'s key equals `cacheKey` of its image with `tesseractIdentity()` and `{}`; `corpus/ocr/<key>.json` parses with `parseCacheEntry` and its `image.sha256` matches the file
    - _Requirements: 12.5_

- [ ] 12. Implement the repair command
  - [ ] 12.1 Implement `report.ts`
    - `apps/photo-to-playable/src/cli/report.ts` (pure): `formatLineResult(index, row, lineRepair)` producing the design's printed lines (status label, Row_String as read, `before`/`after` when the chosen candidate has edits, candidate count for `AMBIGUOUS`, reason for `UNRESOLVED`), `summarise(page, selection, adapterId, cache)`, `buildReport(...)` returning the `RepairReport` of the design
    - _Requirements: 13.4, 13.5, 13.6_
  - [ ] 12.2 Implement `repair.ts` and the Node deps
    - `apps/photo-to-playable/src/cli/repair.ts`: `REPAIR_USAGE` (options, the three environment variables, exit codes), `RepairIo` (structural copy of `CliIo`), `RepairDeps`, `runRepair(io, deps)`: parse arguments like `typeset.ts`; `findDialect`; read the image (exit 3), `sniffMediaType` (exit 1); build the adapter (`tesseract` default, `cached` read-only over `--cache` default `corpus/ocr` with `tesseractIdentity()`, `vision` only with `REVENANT_VISION_API_KEY` and `REVENANT_VISION_MODEL`, else exit 2; `--cache` wraps tesseract and vision read-write); print the vision notice naming the base URL host before the request; `recognize`; `selectRows` (no row → exit 1); `repairPage`; print rows and summary; write `--json` (exit 3 on failure); close the adapter in `finally`; exit 0 when `exportable`, else 1; adapter errors → exit 1
    - `apps/photo-to-playable/src/cli/node-deps.ts`: `nodeRepairDeps()` per the design
    - _Requirements: 13.1, 13.2, 13.3, 13.7, 13.8, 13.9, 13.10, 13.11, 16.1_
  - [ ] 12.3 Register the command in the dispatcher
    - `apps/cli/src/dispatch.ts`: add `repair: { run: io => runRepair(io, nodeRepairDeps()), summary: … }` to `COMMANDS`, importing from `@revenant/photo-to-playable/cli` (export `nodeRepairDeps` through the same entry)
    - `apps/cli/package.json`: add `@revenant/photo-to-playable` (workspace) to dependencies; run `pnpm install`
    - _Requirements: 13.1, 13.11_
  - [ ]\* 12.4 Write repair-command example tests
    - `apps/photo-to-playable/test/repair.test.ts` with a fake `RepairIo` and fake `RepairDeps` (fake adapter pages built in memory from `corpus/truth.json` rows with a few confusions): exit 0 on an exportable page, exit 1 for a page needing a person, non-image bytes, no rows, a `cached` miss and a vision `http` error; exit 2 for each usage error and for vision without either variable (and the fake `fetch` not called); exit 3 for unreadable image and unwritable report; the vision notice; `--help`; the printed before/after lines; the `--json` report fields
    - _Requirements: 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11_
  - [ ]\* 12.5 Write the cached end-to-end and dispatcher tests
    - `apps/photo-to-playable/test/repair.cached.test.ts`: `runRepair` with `nodeRepairDeps()` on the Sample_Manifest image with `--adapter cached` (no Tesseract runs), checks the report shape and that the exit code matches `exportable`
    - `apps/cli/test/main.test.ts`: the usage lists `repair`
    - _Requirements: 13.1, 13.3, 13.11, 12.5_

- [ ] 13. Checkpoint: Node path, corpus cache and command complete
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root; all exit 0
  - Commit with `git add packages/ocr apps/photo-to-playable apps/cli tools/corpus-images corpus/synthetic corpus/ocr package.json pnpm-lock.yaml` and message `feat(ocr): node codec, synthetic render, corpus OCR cache and repair command`

- [ ] 14. Synthetic accuracy and real-photo regeneration
  - [ ]\* 14.1 Write and run the synthetic accuracy test
    - `packages/ocr/test/ocr/synthetic-accuracy.test.ts`: read the Sample_Manifest's Cache_Entry for the Synthetic_Render, `selectRows`, `repairPage`, `compareWithTruth(..., 'synthetic')`; print the report labelled `SYNTHETIC: not a G1 result`; assert only that the counts add up and the rates are within bounds
    - Record in `docs/decisions.md`: the printed numbers, the Cache_Key, the command, the timing of the real Tesseract run from task 10.2 or 11.2, and the OCR errors seen that the confusion map lacks (assumption O11), labelled synthetic
    - _Requirements: 14.6, 14.7_
  - [ ] 14.2 Regenerate the sample from the real photo when it exists
    - Run `pnpm corpus:ocr`. If `corpus/photos/straight.jpg` is absent, confirm the run prints the H2 message, leaves `corpus/ocr/sample.json` on the Synthetic_Render and exits 0, and stop here with nothing to commit
    - If the photos exist, check that `corpus/ocr/sample.json` now names `corpus/photos/straight.jpg` with the label `photo`, that the new entries pass `parseCacheEntry`, and that `pnpm test` still passes; real-photo accuracy stays out of scope (G1)
    - _Requirements: 12.2, 12.3_

- [ ] 15. Update steering, licences and records
  - [ ] 15.1 Update `structure.md` and `tech.md`
    - `.kiro/steering/structure.md`: mark `packages/ocr` and `apps/photo-to-playable` `(exists)` with one-line descriptions; add `tools/corpus-images`, `corpus/synthetic/` and `corpus/ocr/`; extend the `corpus/` placement rule to the synthetic render and the cached OCR of the project's own page (regenerated with `pnpm corpus:render` and `pnpm corpus:ocr`, never edited by hand)
    - `.kiro/steering/tech.md` "OCR" and "Network": tesseract.js 7.0.0, the `4.0.0_best_int` eng model supplied as npm packages (no runtime download), `@napi-rs/canvas` for Node decoding, the vision environment variables, and the root scripts `corpus:render` and `corpus:ocr`
    - _Requirements: 17.1, 17.2_
  - [ ] 15.2 Regenerate the licence table
    - Run `node tools/license-report/report.mjs` and replace the table in `docs/licenses.md` with its output; extend "Shipped runtime dependencies" with `tesseract.js`, `tesseract.js-core`, `@tesseract.js-data/eng` and `@napi-rs/canvas`, the Apache-2.0 notice requirement for the copied Model_Files, and the MIT/Apache-2.0 statement for the eng data
    - _Requirements: 16.4_
  - [ ] 15.3 Record the decisions
    - `docs/decisions.md`, each with date, decision, reason and evidence: model supply and choice (sizes and licences as read from the installed packages), Tesseract settings and the offline options, the image-preparation split with the VERIFY 1 orientation finding, the row rule, the cache key and entry format, the vision request and confidence policy, the CLI I/O and exit codes, the Synthetic_Render facts printed by task 11.1, VERIFY 2–5 outcomes, and the licences
    - _Requirements: 16.4, 17.3_
  - [ ] 15.4 Append the evidence-log entry
    - `docs/kiro-log.md`: one entry `## <date> — ocr-adapters: …` with the template bullets (Kiro feature used / What I asked / configured / What Kiro produced / What went wrong or surprised me / Evidence), written from real results only
    - _Requirements: 17.4_

- [ ] 16. Final verification, commit and push
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root; all exit 0
  - Commit with `git add docs .kiro/steering .kiro/specs/ocr-adapters packages/ocr corpus/ocr` and message `docs(ocr): steering, licences, decisions, synthetic accuracy and evidence log`
  - Attempt `git push origin HEAD` once (never force); if it is blocked or does not finish, append the unpushed commit hashes (from `git log --oneline origin/main..HEAD`) to the push list in `docs/HUMAN_TODO.md`, commit that file alone, and do not retry
  - _Requirements: 17.5, 17.6, 17.7_

## Notes

- Property-test sub-tasks (2.4, 3.2, 3.3, 3.4, 5.2, 6.3, 7.2, 8.2, 8.3) are required (no `*`): the property evidence is a project deliverable. Task 2.2 (shared generators and fakes) is required because those properties import it.
- Sub-tasks marked `*` are optional example, integration and OCR_Project tests (1.4, 2.5, 3.5, 4.2, 5.3, 6.4, 7.3, 10.2, 11.3, 11.4, 12.4, 12.5, 14.1). Task 14.1 is optional because it reports synthetic numbers, not a correctness gate; skipping it leaves Requirement 14.7 unrecorded.
- The model and core arrive with `pnpm install` (assumption O1), so the OCR_Project tests run in CI too. They assert only the contract, because tesseract.js picks a different WASM build per CPU; `describe.skipIf` covers a pruned install or a platform without a `@napi-rs/canvas` binary.
- Only `src/vision.ts` contains a `fetch` call. The Repair_Command hands `fetch` to an adapter only for `--adapter vision` with both environment variables set, and prints a notice first.
- The browser image codec and the copying of `BROWSER_ASSETS` into the hosted build belong to the `apps` spec; this spec delivers the browser-safe adapters, `browserTesseractPaths` and the asset list.
- Commits happen at tasks 9, 13 and 16; task 16 pushes. If the push is blocked, as in earlier specs, task 16 records the hashes in `docs/HUMAN_TODO.md` and the run ends.
- Legal: committed images and OCR results are of the project's own `corpus/page.pdf` only, under `corpus/` (the listing guard exempts only `corpus/` and `local/`). No magazine page, listing, scan or Proofreader material is used.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["2.1", "6.2"] },
    { "id": 4, "tasks": ["2.2", "2.3", "3.1", "4.1", "7.1"] },
    {
      "id": 5,
      "tasks": [
        "2.4",
        "2.5",
        "3.2",
        "3.3",
        "3.4",
        "3.5",
        "4.2",
        "5.1",
        "6.1",
        "7.2",
        "7.3"
      ]
    },
    { "id": 6, "tasks": ["5.2", "5.3", "6.3", "6.4", "8.1"] },
    { "id": 7, "tasks": ["1.4", "8.2", "8.3"] },
    { "id": 8, "tasks": ["9"] },
    { "id": 9, "tasks": ["10.1", "11.1", "12.1"] },
    { "id": 10, "tasks": ["10.2", "11.2", "12.2"] },
    { "id": 11, "tasks": ["11.3", "11.4", "12.3", "12.4"] },
    { "id": 12, "tasks": ["12.5"] },
    { "id": 13, "tasks": ["13"] },
    { "id": 14, "tasks": ["14.1"] },
    { "id": 15, "tasks": ["14.2", "15.1", "15.2"] },
    { "id": 16, "tasks": ["15.3", "15.4"] },
    { "id": 17, "tasks": ["16"] }
  ]
}
```
