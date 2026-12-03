/**
 * Node-only entry point of `@revenant/ocr`, imported as `@revenant/ocr/node`
 * (ocr-adapters Req 4.2, 4.5, 4.6, 6.7, 10.7).
 *
 * - {@link nodeCodec}: the Node Image_Codec over `@napi-rs/canvas`, loaded
 *   lazily so that importing this module never needs the native binary.
 * - {@link nodeTesseractPaths} and {@link tesseractModelAvailable}: the
 *   local Model_Files, found through Node module resolution, so the
 *   Tesseract worker reads its language data from disk and never downloads.
 * - {@link fileCacheStore}: a Cache_Store of `<dir>/<key>.json` files.
 * - {@link installedVersion}: the version of an installed package.
 *
 * EXIF orientation (design VERIFY 1): `@napi-rs/canvas` 1.2.1 `loadImage`
 * already decodes an orientation-6 JPEG in display orientation (a stored
 * 40 × 20 image loads as 20 × 40). {@link nodeCodec} does not rely on that:
 * it probes the installed version once with an in-memory JPEG and applies
 * {@link applyOrientation} itself only when the loader does not.
 *
 * @packageDocumentation
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
  applyOrientation,
  jpegOrientation,
  type ImageCodec,
  type Raster,
} from '../image.ts'
import type { CacheStore } from '../cache.ts'
import {
  DEFAULT_TESSERACT_CONFIG,
  TESSERACT_PACKAGES,
  type TesseractPaths,
} from '../tesseract.ts'
import { OcrAdapterError } from '../types.ts'

type CanvasModule = typeof import('@napi-rs/canvas')

const require = createRequire(import.meta.url)

// ---------------------------------------------------------------------------
// Image codec
// ---------------------------------------------------------------------------

let canvasModule: Promise<CanvasModule> | undefined

/** Imports `@napi-rs/canvas` once; the rejection is kept when it is absent. */
function loadCanvas(): Promise<CanvasModule> {
  canvasModule ??= import('@napi-rs/canvas')
  return canvasModule
}

/** Whether `@napi-rs/canvas` loads and can create a canvas on this machine. */
export async function canvasAvailable(): Promise<boolean> {
  try {
    const { createCanvas } = await loadCanvas()
    createCanvas(1, 1)
    return true
  } catch {
    return false
  }
}

/** `Exif\0\0` followed by a little-endian TIFF header and one IFD0 entry. */
function exifOrientationSegment(orientation: number): Uint8Array {
  const payload = [
    // "Exif" and two zero bytes.
    0x45,
    0x78,
    0x69,
    0x66,
    0x00,
    0x00,
    // TIFF header: "II", 42, IFD0 at offset 8.
    0x49,
    0x49,
    0x2a,
    0x00,
    0x08,
    0x00,
    0x00,
    0x00,
    // One entry: tag 0x0112 (Orientation), type SHORT, count 1, the value.
    0x01,
    0x00,
    0x12,
    0x01,
    0x03,
    0x00,
    0x01,
    0x00,
    0x00,
    0x00,
    orientation,
    0x00,
    0x00,
    0x00,
    // No next IFD.
    0x00,
    0x00,
    0x00,
    0x00,
  ]
  const length = payload.length + 2
  return Uint8Array.from([0xff, 0xe1, length >> 8, length & 0xff, ...payload])
}

/** The JPEG with an APP1 Exif segment inserted right after its SOI marker. */
function withExifOrientation(
  jpeg: Uint8Array,
  orientation: number,
): Uint8Array {
  const segment = exifOrientationSegment(orientation)
  const out = new Uint8Array(jpeg.length + segment.length)
  out.set(jpeg.subarray(0, 2), 0)
  out.set(segment, 2)
  out.set(jpeg.subarray(2), 2 + segment.length)
  return out
}

const PROBE_WIDTH = 4
const PROBE_HEIGHT = 2

let orientationProbe: Promise<boolean> | undefined

/**
 * Whether the installed `loadImage` applies EXIF orientation: a 4 × 2 JPEG
 * tagged with orientation 6 loads as 2 × 4 when it does. Run once.
 */
function loaderAppliesOrientation(canvas: CanvasModule): Promise<boolean> {
  orientationProbe ??= (async () => {
    const c = canvas.createCanvas(PROBE_WIDTH, PROBE_HEIGHT)
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, PROBE_WIDTH, PROBE_HEIGHT)
    const jpeg = await c.encode('jpeg', 90)
    const img = await canvas.loadImage(withExifOrientation(jpeg, 6))
    if (img.width === PROBE_HEIGHT && img.height === PROBE_WIDTH) return true
    if (img.width === PROBE_WIDTH && img.height === PROBE_HEIGHT) return false
    throw new Error(
      `orientation probe: a ${PROBE_WIDTH} x ${PROBE_HEIGHT} JPEG loaded as ${img.width} x ${img.height}`,
    )
  })()
  return orientationProbe
}

/** The Node Image_Codec, and whether its loader applies EXIF orientation itself. */
export type NodeCodec = ImageCodec & {
  readonly loaderAppliesOrientation: boolean
}

/**
 * Creates the Node Image_Codec (Req 6.7) over `@napi-rs/canvas`.
 *
 * `decode` loads PNG, JPEG or WebP bytes with `loadImage`, draws them on a
 * canvas and reads the RGBA pixels with `getImageData`; the Raster is in the
 * image's display orientation, so an orientation-6 JPEG comes back with its
 * stored width and height swapped. Bytes are only ever passed as a buffer,
 * never as a path or URL. `encodePng` puts the Raster on a canvas and
 * encodes it as PNG without metadata.
 *
 * @throws when `@napi-rs/canvas` cannot be loaded (see {@link canvasAvailable}).
 */
export async function nodeCodec(): Promise<NodeCodec> {
  const canvas = await loadCanvas()
  const applied = await loaderAppliesOrientation(canvas)
  return {
    loaderAppliesOrientation: applied,
    async decode(image) {
      const img = await canvas.loadImage(image.bytes)
      const { width, height } = img
      if (width === 0 || height === 0) {
        throw new Error(`the decoded image is ${width} x ${height} pixels`)
      }
      const c = canvas.createCanvas(width, height)
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const raster: Raster = {
        width,
        height,
        data: ctx.getImageData(0, 0, width, height).data,
      }
      return applied
        ? raster
        : applyOrientation(raster, jpegOrientation(image.bytes))
    },
    async encodePng(raster) {
      const { width, height } = raster
      const c = canvas.createCanvas(width, height)
      const ctx = c.getContext('2d')
      // ImageData wants an ArrayBuffer-backed array; copy only when needed.
      const data =
        raster.data.buffer instanceof ArrayBuffer
          ? (raster.data as Uint8ClampedArray<ArrayBuffer>)
          : new Uint8ClampedArray(raster.data)
      ctx.putImageData(new canvas.ImageData(data, width, height), 0, 0)
      const png = await c.encode('png')
      return new Uint8Array(png.buffer, png.byteOffset, png.byteLength)
    },
  }
}

// ---------------------------------------------------------------------------
// Model files and versions
// ---------------------------------------------------------------------------

/**
 * A `require` that resolves from tesseract.js's own folder: under pnpm's
 * strict layout `tesseract.js-core` is reachable only from there, which is
 * also where tesseract.js's Node worker loads it from.
 */
function tesseractRequire(): NodeJS.Require {
  return createRequire(
    require.resolve(`${TESSERACT_PACKAGES.tesseract}/package.json`),
  )
}

/** The absolute path of `<pkg>/package.json`, from this package or else from tesseract.js. */
function resolvePackageJson(pkg: string): string {
  const request = `${pkg}/package.json`
  try {
    return require.resolve(request)
  } catch (error) {
    try {
      return tesseractRequire().resolve(request)
    } catch {
      throw new OcrAdapterError('config', `package ${pkg} is not installed`, {
        cause: error,
      })
    }
  }
}

/**
 * Returns the `version` of the installed package `pkg`, resolved from
 * `@revenant/ocr` or, failing that, from `tesseract.js`.
 *
 * @throws OcrAdapterError of kind `config` when the package is not installed
 *   or its `package.json` has no string `version`.
 */
export function installedVersion(pkg: string): string {
  const file = resolvePackageJson(pkg)
  const manifest: unknown = require(file)
  const version =
    typeof manifest === 'object' && manifest !== null
      ? (manifest as { version?: unknown }).version
      : undefined
  if (typeof version !== 'string' || version === '') {
    throw new OcrAdapterError('config', `${file} has no version`)
  }
  return version
}

/** The language-data file inside the model folder. */
const MODEL_FILE = 'eng.traineddata.gz'

/**
 * Returns the Node paths of the Model_Files (Req 4.2, 4.6): `langPath` is
 * the `4.0.0_best_int` folder of the installed `@tesseract.js-data/eng`, a
 * filesystem directory holding `eng.traineddata.gz`. The worker script and
 * the core builds are left to tesseract.js, which loads them from
 * `node_modules`. `versions` holds the installed versions of `tesseract.js`,
 * `tesseract.js-core` and `@tesseract.js-data/eng`.
 *
 * @throws OcrAdapterError of kind `config` when a package or the model file
 *   is missing.
 */
export function nodeTesseractPaths(): TesseractPaths {
  const dataDir = dirname(resolvePackageJson(TESSERACT_PACKAGES.langData))
  const langPath = join(dataDir, DEFAULT_TESSERACT_CONFIG.model)
  if (!existsSync(join(langPath, MODEL_FILE))) {
    throw new OcrAdapterError(
      'config',
      `the Tesseract model ${join(langPath, MODEL_FILE)} is missing`,
    )
  }
  return {
    langPath,
    versions: {
      [TESSERACT_PACKAGES.tesseract]: installedVersion(
        TESSERACT_PACKAGES.tesseract,
      ),
      [TESSERACT_PACKAGES.core]: installedVersion(TESSERACT_PACKAGES.core),
      [TESSERACT_PACKAGES.langData]: installedVersion(
        TESSERACT_PACKAGES.langData,
      ),
    },
  }
}

/**
 * Whether the Model_Files resolve on disk (Req 4.5): the eng model file,
 * `tesseract.js` and `tesseract.js-core`. Tests skip with a reason when not.
 */
export function tesseractModelAvailable(): boolean {
  try {
    nodeTesseractPaths()
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// File cache store
// ---------------------------------------------------------------------------

/** A key that is safe as a file name: no separator, dot or empty string. */
const SAFE_KEY = /^[A-Za-z0-9_-]+$/

function entryPath(dir: string, key: string): string {
  if (!SAFE_KEY.test(key)) {
    throw new OcrAdapterError(
      'config',
      `cache key ${JSON.stringify(key)} is not a safe file name`,
    )
  }
  return join(dir, `${key}.json`)
}

/**
 * A Cache_Store that keeps each entry in `<dir>/<key>.json` (Req 10.7).
 * `get` resolves `undefined` when the file does not exist; `put` creates
 * `dir` (and its parents) first. Other filesystem errors reject unchanged,
 * with their `code` and `path`. A key holding anything other than letters,
 * digits, `_` and `-` rejects with an OcrAdapterError of kind `config`.
 */
export function fileCacheStore(dir: string): CacheStore {
  return {
    async get(key) {
      const file = entryPath(dir, key)
      try {
        return await readFile(file, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
        throw error
      }
    },
    async put(key, json) {
      const file = entryPath(dir, key)
      await mkdir(dir, { recursive: true })
      await writeFile(file, json, 'utf8')
    },
  }
}
