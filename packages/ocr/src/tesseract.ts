/**
 * The Tesseract adapter (ocr-adapters Req 4, 5, 6).
 *
 * {@link createTesseractAdapter} runs tesseract.js 7 with every file supplied
 * locally: the caller passes explicit paths ({@link TesseractPaths}), the
 * worker never writes a language cache (`cacheMethod: 'none'`), and an empty
 * or URL-like path is refused, because tesseract.js falls back to a CDN when
 * a path is unset. The settings suit a monospaced listing page: the LSTM
 * engine (OEM 1), one uniform block (PSM 6), the MVP charset as whitelist,
 * runs of spaces kept, and Tesseract's own deskew (`rotateAuto`).
 *
 * With an injected {@link ImageCodec}, the image is decoded in its EXIF
 * orientation, turned to grayscale, optionally binarised at its Otsu
 * threshold and re-encoded as PNG; its height gives the DPI hint. Without a
 * codec the bytes go to Tesseract unchanged.
 *
 * {@link fromTesseractPage} is the pure conversion of Tesseract's `blocks`
 * output to an {@link OcrPage} (Req 5.4–5.8). It never reads a word's
 * alternative characters (`choices`): repair candidates come only from the
 * Dialect's static confusion map.
 *
 * Browser-safe: no `node:` imports and no canvas (Req 1.4). `tesseract.js`
 * is imported lazily, the first time a default worker is created.
 *
 * @packageDocumentation
 */
import { MVP_CHARSET_MAX, MVP_CHARSET_MIN } from '@revenant/core'
import {
  binarize,
  estimateDpi,
  grayscale,
  otsuThreshold,
  type ImageCodec,
} from './image.ts'
import {
  OcrAdapterError,
  validateRecognizeOptions,
  type AdapterIdentity,
  type Bbox,
  type OcrAdapter,
  type OcrImage,
  type OcrLine,
  type OcrPage,
  type RecognizeOptions,
} from './types.ts'

/** The adapter id of the Tesseract_Adapter. */
export const TESSERACT_ADAPTER_ID = 'tesseract'

/** Every MVP_Charset character, `$20`–`$5F` in code order (64 characters). */
export const MVP_WHITELIST: string = Array.from(
  { length: MVP_CHARSET_MAX - MVP_CHARSET_MIN + 1 },
  (_, i) => String.fromCharCode(MVP_CHARSET_MIN + i),
).join('')

/** The recognition settings; all of them are part of the Adapter_Identity. */
export interface TesseractConfig {
  readonly lang: 'eng'
  /** The `@tesseract.js-data/eng` model folder. */
  readonly model: '4.0.0_best_int'
  /** OCR engine mode 1: the LSTM engine only. */
  readonly oem: 1
  /** Page segmentation mode 6: a single uniform block of text. */
  readonly psm: 6
  readonly whitelist: string
  readonly preserveInterwordSpaces: true
  /** Let Tesseract measure and correct the page's skew. */
  readonly rotateAuto: boolean
  /** Apply our Otsu threshold before Tesseract (needs a codec). */
  readonly binarize: boolean
}

/** The default settings (Req 5.1): deskew on, our binarisation off. */
export const DEFAULT_TESSERACT_CONFIG: TesseractConfig = {
  lang: 'eng',
  model: '4.0.0_best_int',
  oem: 1,
  psm: 6,
  whitelist: MVP_WHITELIST,
  preserveInterwordSpaces: true,
  rotateAuto: true,
  binarize: false,
}

/** The Adapter_Identity of a Tesseract_Adapter with `config`. */
export function tesseractIdentity(
  config: TesseractConfig = DEFAULT_TESSERACT_CONFIG,
): AdapterIdentity {
  return {
    id: TESSERACT_ADAPTER_ID,
    config: {
      lang: config.lang,
      model: config.model,
      oem: config.oem,
      psm: config.psm,
      whitelist: config.whitelist,
      preserveInterwordSpaces: config.preserveInterwordSpaces,
      rotateAuto: config.rotateAuto,
      binarize: config.binarize,
    },
  }
}

/** The package names whose installed versions {@link TesseractPaths} records. */
export const TESSERACT_PACKAGES = {
  tesseract: 'tesseract.js',
  core: 'tesseract.js-core',
  langData: '@tesseract.js-data/eng',
} as const

/**
 * Where the worker finds its files, and the installed package versions
 * (keyed by the names in {@link TESSERACT_PACKAGES}).
 */
export interface TesseractPaths {
  /** The folder holding `eng.traineddata.gz`: a filesystem path in Node, a same-origin URL path in a browser. */
  readonly langPath: string
  /** The worker script; tesseract.js's own file in Node when absent. */
  readonly workerPath?: string
  /** The folder of the `tesseract.js-core` builds; `node_modules` in Node when absent. */
  readonly corePath?: string
  readonly versions: Readonly<Record<string, string>>
}

/** A file the hosted build copies: an npm package path and its target under the asset base. */
export interface BrowserAsset {
  /** The source, as `<package>/<path inside the package>`. */
  readonly from: string
  /** The target path relative to the asset base. */
  readonly to: string
}

const ASSET_DIR = 'tesseract'
const WORKER_FILE = `${ASSET_DIR}/worker.min.js`
const CORE_DIR = `${ASSET_DIR}/core`
const LANG_DIR = `${ASSET_DIR}/lang`
const LICENCE_DIR = `${ASSET_DIR}/licenses`
const CORE_BUILDS = [
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js',
]

/**
 * The Model_Files a browser needs, with the same-origin targets that
 * {@link browserTesseractPaths} points at (Req 4.3): the worker script, the
 * three LSTM core builds (the worker picks one by CPU support), the eng
 * model, and the licence files of the packages that ship one.
 * `@tesseract.js-data/eng` 1.0.0 ships no licence file.
 */
export const BROWSER_ASSETS: readonly BrowserAsset[] = [
  {
    from: `${TESSERACT_PACKAGES.tesseract}/dist/worker.min.js`,
    to: WORKER_FILE,
  },
  ...CORE_BUILDS.map(file => ({
    from: `${TESSERACT_PACKAGES.core}/${file}`,
    to: `${CORE_DIR}/${file}`,
  })),
  {
    from: `${TESSERACT_PACKAGES.langData}/${DEFAULT_TESSERACT_CONFIG.model}/eng.traineddata.gz`,
    to: `${LANG_DIR}/eng.traineddata.gz`,
  },
  {
    from: `${TESSERACT_PACKAGES.tesseract}/LICENSE.md`,
    to: `${LICENCE_DIR}/${TESSERACT_PACKAGES.tesseract}.LICENSE.md`,
  },
  {
    from: `${TESSERACT_PACKAGES.core}/LICENSE`,
    to: `${LICENCE_DIR}/${TESSERACT_PACKAGES.core}.LICENSE`,
  },
]

/**
 * Returns the browser paths under a same-origin `assetBase` (Req 4.3, 4.4).
 *
 * `assetBase` must start with `/` and not with `//` or `/\` (both of which a
 * browser reads as another host), and may hold no whitespace or control
 * character (the URL parser drops tabs and line breaks, which could turn
 * `/<tab>/host` into `//host`). Anything else throws an
 * {@link OcrAdapterError} of kind `config`.
 */
export function browserTesseractPaths(
  assetBase: string,
  versions: Readonly<Record<string, string>>,
): TesseractPaths {
  if (
    typeof assetBase !== 'string' ||
    !assetBase.startsWith('/') ||
    assetBase[1] === '/' ||
    assetBase[1] === '\\' ||
    // eslint-disable-next-line no-control-regex
    /[\s\u0000-\u001f\u007f]/.test(assetBase)
  ) {
    throw new OcrAdapterError(
      'config',
      `assetBase must be a same-origin path starting with "/" (not "//"); got ${JSON.stringify(assetBase)}`,
    )
  }
  const base = assetBase.endsWith('/') ? assetBase : `${assetBase}/`
  return {
    workerPath: base + WORKER_FILE,
    corePath: base + CORE_DIR,
    langPath: base + LANG_DIR,
    versions: { ...versions },
  }
}

// ---------------------------------------------------------------------------
// Tesseract output (the subset read)
// ---------------------------------------------------------------------------

/** A recognised symbol; only its confidence (0–100) is read. */
export interface TesseractSymbol {
  readonly confidence: number
}
/** A recognised word. Its `choices` are deliberately not declared. */
export interface TesseractWord {
  readonly symbols: readonly TesseractSymbol[]
}
export interface TesseractLine {
  /** The line's text, usually ending in `\n`. */
  readonly text: string
  /** The line confidence, 0–100. */
  readonly confidence: number
  readonly bbox: Bbox
  readonly words: readonly TesseractWord[]
}
export interface TesseractParagraph {
  readonly lines: readonly TesseractLine[]
}
export interface TesseractBlock {
  readonly paragraphs: readonly TesseractParagraph[]
}
/** The subset of tesseract.js 7's `Page` that {@link fromTesseractPage} reads. */
export interface TesseractPageData {
  readonly blocks: readonly TesseractBlock[] | null
  /** The rotation `rotateAuto` applied, in radians. */
  readonly rotateRadians?: number | null
}

/** A Tesseract confidence (0–100) as a value from 0 to 1; NaN gives 0. */
function scaleConfidence(c: number): number {
  const v = c / 100
  if (Number.isNaN(v)) return 0
  return Math.min(1, Math.max(0, v))
}

const WHITESPACE = /\s/

/**
 * The confidence of each UTF-16 code unit of `text` (Req 5.6, 5.7).
 *
 * When the line's symbol count equals the number of non-whitespace code
 * units, symbols map in order onto them, and each whitespace unit takes the
 * lower confidence of its nearest non-whitespace neighbours (the one that
 * exists when only one does). A line of whitespace only has no neighbours
 * and takes the line confidence. When the counts differ, every unit takes
 * the line confidence.
 */
function lineConfidences(text: string, line: TesseractLine): number[] {
  const fallback = scaleConfidence(line.confidence)
  const symbols = line.words.flatMap(word => word.symbols)
  const isSpace = Array.from({ length: text.length }, (_, i) =>
    WHITESPACE.test(text[i]!),
  )
  const nonSpace = isSpace.filter(s => !s).length
  if (symbols.length !== nonSpace)
    return new Array<number>(text.length).fill(fallback)

  const out = new Array<number>(text.length)
  let next = 0
  for (let i = 0; i < text.length; i++) {
    if (!isSpace[i]) out[i] = scaleConfidence(symbols[next++]!.confidence)
  }
  // Nearest non-whitespace confidence to the left of each position.
  const left = new Array<number | undefined>(text.length)
  let last: number | undefined
  for (let i = 0; i < text.length; i++) {
    if (!isSpace[i]) last = out[i]
    left[i] = last
  }
  let right: number | undefined
  for (let i = text.length - 1; i >= 0; i--) {
    if (!isSpace[i]) {
      right = out[i]
      continue
    }
    const l = left[i]
    if (l === undefined && right === undefined) out[i] = fallback
    else if (l === undefined) out[i] = right!
    else if (right === undefined) out[i] = l
    else out[i] = Math.min(l, right)
  }
  return out
}

/**
 * Converts Tesseract's `blocks` output to an {@link OcrPage} (Req 5.4–5.8).
 *
 * Lines are taken in block, paragraph and line order. Each keeps its text
 * without one trailing `\n` and its bbox; lines left empty are dropped.
 * Confidences follow {@link lineConfidences}. `rotationRadians` is the
 * rotation Tesseract applied, 0 when none. Alternative characters
 * (`choices`) are never read.
 */
export function fromTesseractPage(data: TesseractPageData): OcrPage {
  const lines: OcrLine[] = []
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const text = line.text.endsWith('\n')
          ? line.text.slice(0, -1)
          : line.text
        if (text === '') continue
        const { x0, y0, x1, y1 } = line.bbox
        lines.push({
          text,
          confidence: lineConfidences(text, line),
          bbox: { x0, y0, x1, y1 },
        })
      }
    }
  }
  return {
    adapter: TESSERACT_ADAPTER_ID,
    lines,
    rotationRadians: data.rotateRadians ?? 0,
  }
}

// ---------------------------------------------------------------------------
// The adapter
// ---------------------------------------------------------------------------

/** The part of a tesseract.js 7 worker the adapter uses. */
export interface TesseractWorkerLike {
  setParameters(p: Record<string, string>): Promise<unknown>
  recognize(
    image: Uint8Array,
    options: { rotateAuto: boolean },
    output: { blocks: true; text: false },
  ): Promise<{ data: TesseractPageData }>
  terminate(): Promise<unknown>
}

/** tesseract.js's `createWorker(lang, oem, options)`, or a fake. */
export type CreateWorkerLike = (
  lang: string,
  oem: number,
  options: Record<string, unknown>,
) => Promise<TesseractWorkerLike>

export interface TesseractAdapterOptions {
  readonly paths: TesseractPaths
  readonly config?: TesseractConfig
  /** Decodes and re-encodes the image; without one the bytes pass unchanged. */
  readonly codec?: ImageCodec
  /** Defaults to tesseract.js's `createWorker`. */
  readonly createWorker?: CreateWorkerLike
}

/** The Tesseract_Adapter, with `close()` to terminate its worker. */
export type TesseractAdapter = OcrAdapter & { close(): Promise<void> }

/**
 * tesseract.js's own `createWorker`, loaded on first use.
 *
 * tesseract.js 7 accepts a `Uint8Array` at run time (its Node and browser
 * `loadImage` both copy it with `new Uint8Array(image)`), but its `ImageLike`
 * type lists `Buffer` and not `Uint8Array`, so the image is cast here.
 */
const defaultCreateWorker: CreateWorkerLike = async (lang, oem, options) => {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker(lang, oem, options)
  type ImageLike = Parameters<typeof worker.recognize>[0]
  return {
    setParameters: p => worker.setParameters(p),
    recognize: (image, opts, output) =>
      worker.recognize(image as unknown as ImageLike, opts, output),
    terminate: () => worker.terminate(),
  }
}

/** A scheme (`x:`, two characters or more, so `C:\` is not one) or `//`. */
const URL_LIKE = /^(?:[a-z][a-z0-9+.-]+:|\/\/|\\\\)/i

/** Throws `config` unless `value` is a non-empty local path (or absent when optional). */
function checkPath(name: string, value: unknown, required: boolean): void {
  if (value === undefined && !required) return
  if (typeof value !== 'string' || value === '' || URL_LIKE.test(value)) {
    throw new OcrAdapterError(
      'config',
      `${name} must be a non-empty local or same-origin path, not a URL; got ${JSON.stringify(value)}`,
    )
  }
}

function asError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Creates the Tesseract_Adapter (Req 4.1, 4.6, 5.1–5.3, 5.9, 6.1, 6.2, 6.8).
 *
 * The worker is created on the first `recognize` with the explicit paths,
 * `cacheMethod: 'none'`, `gzip: true`, OEM 1 and silent logger and error
 * handlers, then given PSM 6, the whitelist and `preserve_interword_spaces`.
 * Calls run one at a time on that worker, each setting its own
 * `user_defined_dpi` (`0`, Tesseract's "unset", when there is no hint).
 * Codec failures reject with `decode`, worker failures with `engine` (the
 * worker is then terminated and recreated on the next call), bad options
 * and calls after `close()` with `config`.
 *
 * @throws OcrAdapterError of kind `config` when a path is empty or a URL.
 */
export function createTesseractAdapter(
  o: TesseractAdapterOptions,
): TesseractAdapter {
  const config = o.config ?? DEFAULT_TESSERACT_CONFIG
  const { paths, codec } = o
  const createWorker = o.createWorker ?? defaultCreateWorker
  checkPath('langPath', paths.langPath, true)
  checkPath('workerPath', paths.workerPath, false)
  checkPath('corePath', paths.corePath, false)

  const identity = tesseractIdentity(config)
  const versions = { ...paths.versions }
  const workerOptions: Record<string, unknown> = {
    langPath: paths.langPath,
    ...(paths.workerPath === undefined ? {} : { workerPath: paths.workerPath }),
    ...(paths.corePath === undefined ? {} : { corePath: paths.corePath }),
    cacheMethod: 'none',
    gzip: true,
    logger: () => {},
    // Without a handler tesseract.js rethrows a failed job inside its
    // message listener, an uncaught exception; the job's promise already
    // rejects, so nothing is lost.
    errorHandler: () => {},
  }

  let worker: Promise<TesseractWorkerLike> | undefined
  let queue: Promise<unknown> = Promise.resolve()
  let closed = false

  const closedError = (): OcrAdapterError =>
    new OcrAdapterError('config', 'the Tesseract adapter is closed')

  async function discardWorker(): Promise<void> {
    const pending = worker
    worker = undefined
    if (pending === undefined) return
    try {
      await (await pending).terminate()
    } catch {
      // A worker that failed to start or already died has nothing to stop.
    }
  }

  function getWorker(): Promise<TesseractWorkerLike> {
    worker ??= (async () => {
      const w = await createWorker(config.lang, config.oem, workerOptions)
      await w.setParameters({
        tessedit_pageseg_mode: String(config.psm),
        tessedit_char_whitelist: config.whitelist,
        preserve_interword_spaces: config.preserveInterwordSpaces ? '1' : '0',
      })
      return w
    })()
    return worker
  }

  async function prepare(
    image: OcrImage,
    options: RecognizeOptions,
  ): Promise<{ bytes: Uint8Array; dpi: number | undefined }> {
    if (codec === undefined) return { bytes: image.bytes, dpi: options.dpi }
    let step = 'decode'
    try {
      const decoded = await codec.decode(image)
      step = 'grayscale'
      let raster = grayscale(decoded)
      if (config.binarize) {
        step = 'binarize'
        raster = binarize(raster, otsuThreshold(raster))
      }
      step = 'encodePng'
      const bytes = await codec.encodePng(raster)
      return { bytes, dpi: options.dpi ?? estimateDpi(raster) }
    } catch (error) {
      throw new OcrAdapterError(
        'decode',
        `could not prepare the ${image.mediaType} image (${step}): ${asError(error)}`,
        { cause: error, detail: { step } },
      )
    }
  }

  // A call accepted before `close()` still runs; `close()` waits for it.
  async function run(
    image: OcrImage,
    options: RecognizeOptions,
  ): Promise<OcrPage> {
    const { bytes, dpi } = await prepare(image, options)
    let data: TesseractPageData
    try {
      const w = await getWorker()
      await w.setParameters({
        user_defined_dpi: dpi === undefined ? '0' : String(dpi),
      })
      const result = await w.recognize(
        bytes,
        { rotateAuto: config.rotateAuto },
        { blocks: true, text: false },
      )
      data = result.data
    } catch (error) {
      await discardWorker()
      throw new OcrAdapterError(
        'engine',
        `Tesseract failed: ${asError(error)}`,
        {
          cause: error,
        },
      )
    }
    return fromTesseractPage(data)
  }

  return {
    identity,
    provenance() {
      return {
        [TESSERACT_PACKAGES.tesseract]:
          versions[TESSERACT_PACKAGES.tesseract] ?? 'unknown',
        [TESSERACT_PACKAGES.core]:
          versions[TESSERACT_PACKAGES.core] ?? 'unknown',
        langData: `${TESSERACT_PACKAGES.langData}@${versions[TESSERACT_PACKAGES.langData] ?? 'unknown'} ${config.model}`,
      }
    },
    recognize(image, options = {}) {
      if (closed) return Promise.reject(closedError())
      try {
        validateRecognizeOptions(options)
      } catch (error) {
        return Promise.reject(error)
      }
      const result = queue.then(() => run(image, options))
      queue = result.catch(() => {})
      return result
    },
    async close() {
      if (closed) return
      closed = true
      await queue
      await discardWorker()
    },
  }
}
