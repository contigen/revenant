/**
 * Public, browser-safe entry point of `@revenant/ocr` (ocr-adapters Req 1,
 * 2.1).
 *
 * Names are listed explicitly so that module-level constants used only
 * inside the package (`MIN_DPI`, `MAX_DPI`, `TESSERACT_ADAPTER_ID`,
 * `TESSERACT_PACKAGES`, `DEFAULT_VISION_DETAIL` and
 * `DEFAULT_KEY_STORAGE_KEY`) stay out of the public surface. Nothing here may
 * import a `node:` module, `@napi-rs/canvas` or anything under `./node/`
 * (Req 1.4); the Node-only helpers live in `@revenant/ocr/node`. tesseract.js
 * itself is loaded lazily, on the first `recognize` of a Tesseract adapter
 * that uses the default worker.
 *
 * @packageDocumentation
 */
// Page contract, adapter interface and errors (Req 2).
export type {
  AdapterIdentity,
  Bbox,
  JsonValue,
  OcrAdapter,
  OcrAdapterErrorOptions,
  OcrErrorKind,
  OcrImage,
  OcrLine,
  OcrMediaType,
  OcrPage,
  RecognizeOptions,
} from './types.ts'
export {
  OcrAdapterError,
  checkOcrPage,
  sniffMediaType,
  validateRecognizeOptions,
} from './types.ts'
// Listing row selection (Req 3).
export type { DropReason, RowSelection } from './rows.ts'
export { digitLikeSet, selectRows } from './rows.ts'
// Pure image preparation (Req 5.3, 6).
export type { ImageCodec, Raster } from './image.ts'
export {
  applyOrientation,
  binarize,
  estimateDpi,
  grayscale,
  jpegOrientation,
  otsuThreshold,
} from './image.ts'
// Tesseract adapter (Req 4, 5, 6).
export type {
  BrowserAsset,
  CreateWorkerLike,
  TesseractAdapter,
  TesseractAdapterOptions,
  TesseractBlock,
  TesseractConfig,
  TesseractLine,
  TesseractPageData,
  TesseractParagraph,
  TesseractPaths,
  TesseractSymbol,
  TesseractWord,
  TesseractWorkerLike,
} from './tesseract.ts'
export {
  BROWSER_ASSETS,
  DEFAULT_TESSERACT_CONFIG,
  MVP_WHITELIST,
  browserTesseractPaths,
  createTesseractAdapter,
  fromTesseractPage,
  tesseractIdentity,
} from './tesseract.ts'
// Opt-in vision adapter (Req 7).
export type { FetchLike, VisionAdapterOptions, VisionDetail } from './vision.ts'
export {
  DEFAULT_VISION_BASE_URL,
  VISION_PROMPT,
  VISION_PROMPT_VERSION,
  createVisionAdapter,
  parseTranscript,
} from './vision.ts'
// Vision key storage (Req 8).
export type { KeyStore, KeyStoreOptions, StorageLike } from './keystore.ts'
export { createKeyStore } from './keystore.ts'
// Cache key, entries and the caching adapter (Req 9, 10).
export type { CacheEntry, CacheStore, CachedAdapterOptions } from './cache.ts'
export {
  cacheKey,
  canonicalJson,
  createCachedAdapter,
  memoryCacheStore,
  parseCacheEntry,
  serializeCacheEntry,
  sha256Hex,
} from './cache.ts'
// Accuracy against the corpus truth (Req 14).
export type { AccuracyReport, TruthLine } from './accuracy.ts'
export { compareWithTruth, levenshtein, rowString } from './accuracy.ts'
