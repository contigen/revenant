/**
 * Image preparation for the Tesseract adapter (ocr-adapters Req 6).
 *
 * A {@link Raster} holds decoded RGBA pixels. An {@link ImageCodec} turns
 * encoded bytes into a Raster and back into PNG; the Node codec lives in
 * `./node/` and the browser codec in the `apps` spec. Everything else here
 * is a pure function over bytes or Rasters: BT.601 grayscale, the Otsu
 * threshold and binarisation, the EXIF orientation of a JPEG and its
 * application, and the DPI estimate for an A4 page (Req 5.3).
 *
 * No function mutates its input; each returns a new Raster.
 *
 * Browser-safe: no `node:` imports and no canvas (Req 1.4).
 *
 * @packageDocumentation
 */
import { MAX_DPI, MIN_DPI, type OcrImage } from './types.ts'

/** Decoded pixels: `width × height` RGBA quadruples, row by row. */
export interface Raster {
  readonly width: number
  readonly height: number
  /** `4 × width × height` bytes: R, G, B, A for each pixel. */
  readonly data: Uint8ClampedArray
}

/** Turns encoded image bytes into a Raster and a Raster into PNG bytes. */
export interface ImageCodec {
  /** Decode to a Raster in the image's display (EXIF) orientation. */
  decode(image: OcrImage): Promise<Raster>
  encodePng(raster: Raster): Promise<Uint8Array>
}

/** The A4 page height in inches, used by {@link estimateDpi}. */
const A4_HEIGHT_INCHES = 11.69

/** Throws a RangeError unless `r.data` holds exactly `4 × width × height` bytes. */
function checkRaster(r: Raster): void {
  const { width, height, data } = r
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 0 ||
    height < 0 ||
    data.length !== width * height * 4
  ) {
    throw new RangeError(
      `raster: data length ${data.length} does not match ${width} x ${height} RGBA pixels`,
    )
  }
}

/**
 * Returns the raster in grayscale (Req 6.4): R, G and B of every pixel become
 * `round(0.299 R + 0.587 G + 0.114 B)`; alpha, width and height are kept.
 * The sum is taken in integer thousandths, so halves round up exactly.
 */
export function grayscale(r: Raster): Raster {
  checkRaster(r)
  const src = r.data
  const out = new Uint8ClampedArray(src.length)
  for (let i = 0; i < src.length; i += 4) {
    const luma = Math.floor(
      (299 * src[i]! + 587 * src[i + 1]! + 114 * src[i + 2]! + 500) / 1000,
    )
    out[i] = luma
    out[i + 1] = luma
    out[i + 2] = luma
    out[i + 3] = src[i + 3]!
  }
  return { width: r.width, height: r.height, data: out }
}

/**
 * Returns the Otsu threshold (0–255) of a gray raster, read from the R
 * channel: the `t` that maximises the between-class variance of the classes
 * `value ≤ t` and `value > t` over a 256-bin histogram. Ties, including a
 * raster with one gray level or no pixels, give the lowest such `t`.
 *
 * The variance is compared as an exact fraction in BigInt, so ties are exact
 * and the result does not depend on floating-point rounding.
 */
export function otsuThreshold(r: Raster): number {
  checkRaster(r)
  const histogram = new Array<number>(256).fill(0)
  for (let i = 0; i < r.data.length; i += 4) {
    histogram[r.data[i]!]!++
  }
  const total = BigInt(r.width * r.height)
  let sumAll = 0n
  for (let v = 0; v < 256; v++) sumAll += BigInt(v) * BigInt(histogram[v]!)

  // With n0 pixels (sum s0) at or below t and n1 = N - n0 above, the
  // between-class variance is proportional to (N·s0 − n0·S)² / (n0·n1).
  let best = 0
  let bestNum = 0n
  let bestDen = 1n
  let n0 = 0n
  let s0 = 0n
  for (let t = 0; t < 256; t++) {
    const count = BigInt(histogram[t]!)
    n0 += count
    s0 += BigInt(t) * count
    const n1 = total - n0
    if (n0 === 0n || n1 === 0n) continue
    const diff = total * s0 - n0 * sumAll
    const num = diff * diff
    const den = n0 * n1
    if (num * bestDen > bestNum * den) {
      best = t
      bestNum = num
      bestDen = den
    }
  }
  return best
}

/**
 * Returns the raster binarised at `threshold` (Req 6.5): every pixel whose
 * gray value (its R channel) is at most `threshold` becomes 0 and every other
 * pixel 255, in R, G and B; alpha is kept.
 */
export function binarize(r: Raster, threshold: number): Raster {
  checkRaster(r)
  const src = r.data
  const out = new Uint8ClampedArray(src.length)
  for (let i = 0; i < src.length; i += 4) {
    const v = src[i]! <= threshold ? 0 : 255
    out[i] = v
    out[i + 1] = v
    out[i + 2] = v
    out[i + 3] = src[i + 3]!
  }
  return { width: r.width, height: r.height, data: out }
}

/** The EXIF tag number of Orientation. */
const ORIENTATION_TAG = 0x0112
/** The TIFF field type SHORT (16-bit unsigned). */
const TIFF_SHORT = 3
/** `Exif` followed by two zero bytes, at the start of an APP1 payload. */
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]

/**
 * Reads the Orientation tag from the TIFF structure in `bytes[start, end)`;
 * returns `undefined` when the structure is malformed or has no valid tag.
 */
function tiffOrientation(
  bytes: Uint8Array,
  start: number,
  end: number,
): number | undefined {
  if (end - start < 8) return undefined
  const b0 = bytes[start]
  const b1 = bytes[start + 1]
  let little: boolean
  if (b0 === 0x49 && b1 === 0x49) little = true
  else if (b0 === 0x4d && b1 === 0x4d) little = false
  else return undefined

  const u16 = (at: number): number | undefined => {
    if (at < start || at + 2 > end) return undefined
    const a = bytes[at]!
    const b = bytes[at + 1]!
    return little ? a | (b << 8) : (a << 8) | b
  }
  const u32 = (at: number): number | undefined => {
    const lo = u16(little ? at : at + 2)
    const hi = u16(little ? at + 2 : at)
    return lo === undefined || hi === undefined ? undefined : hi * 0x10000 + lo
  }

  if (u16(start + 2) !== 42) return undefined
  const ifdOffset = u32(start + 4)
  if (ifdOffset === undefined) return undefined
  const ifd = start + ifdOffset
  const entries = u16(ifd)
  if (entries === undefined) return undefined
  for (let k = 0; k < entries; k++) {
    const entry = ifd + 2 + k * 12
    const tag = u16(entry)
    if (tag === undefined) return undefined
    if (tag !== ORIENTATION_TAG) continue
    if (u16(entry + 2) !== TIFF_SHORT) return undefined
    const value = u16(entry + 8)
    return value !== undefined && value >= 1 && value <= 8 ? value : undefined
  }
  return undefined
}

/**
 * Returns the EXIF orientation (1–8) of a JPEG (Req 6.6), and 1 for a JPEG
 * without one or for any other bytes. Never throws.
 *
 * Walks the JPEG marker segments from the start of the file to the first
 * APP1 segment holding `Exif\0\0`, then reads tag 0x0112 from IFD0 of its
 * TIFF structure in either byte order (`II` or `MM`). The walk stops at the
 * start of scan, the end of image or the first malformed segment.
 */
export function jpegOrientation(bytes: Uint8Array): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1
  let pos = 2
  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) return 1
    // Any number of 0xFF fill bytes may precede a marker.
    while (pos < bytes.length && bytes[pos] === 0xff) pos++
    if (pos >= bytes.length) return 1
    const marker = bytes[pos]!
    pos++
    // Start of scan or end of image: no metadata segments follow.
    if (marker === 0xda || marker === 0xd9) return 1
    // Standalone markers (TEM and RST0–RST7) carry no length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (pos + 2 > bytes.length) return 1
    const length = (bytes[pos]! << 8) | bytes[pos + 1]!
    const end = pos + length
    if (length < 2 || end > bytes.length) return 1
    const payload = pos + 2
    if (
      marker === 0xe1 &&
      end - payload >= EXIF_HEADER.length &&
      EXIF_HEADER.every((b, i) => bytes[payload + i] === b)
    ) {
      return tiffOrientation(bytes, payload + EXIF_HEADER.length, end) ?? 1
    }
    pos = end
  }
  return 1
}

/**
 * Returns the raster as it is displayed under EXIF orientation `o` (1–8):
 * 2 mirrors left–right, 3 rotates 180°, 4 mirrors top–bottom, 5 transposes,
 * 6 rotates 90° clockwise, 7 transverses and 8 rotates 90° anticlockwise.
 * Orientations 5–8 swap width and height. Any other `o` is treated as 1, and
 * the result is then an unchanged copy.
 */
export function applyOrientation(r: Raster, o: number): Raster {
  checkRaster(r)
  const { width: w, height: h, data: src } = r
  const swap = o === 5 || o === 6 || o === 7 || o === 8
  const outW = swap ? h : w
  const outH = swap ? w : h
  const out = new Uint8ClampedArray(src.length)
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      // (sx, sy) is the stored pixel shown at display position (x, y).
      let sx: number
      let sy: number
      switch (o) {
        case 2:
          sx = w - 1 - x
          sy = y
          break
        case 3:
          sx = w - 1 - x
          sy = h - 1 - y
          break
        case 4:
          sx = x
          sy = h - 1 - y
          break
        case 5:
          sx = y
          sy = x
          break
        case 6:
          sx = y
          sy = h - 1 - x
          break
        case 7:
          sx = w - 1 - y
          sy = h - 1 - x
          break
        case 8:
          sx = w - 1 - y
          sy = x
          break
        default:
          sx = x
          sy = y
      }
      const from = (sy * w + sx) * 4
      const to = (y * outW + x) * 4
      out[to] = src[from]!
      out[to + 1] = src[from + 1]!
      out[to + 2] = src[from + 2]!
      out[to + 3] = src[from + 3]!
    }
  }
  return { width: outW, height: outH, data: out }
}

/**
 * Returns the DPI of an A4 page that fills the raster's height (Req 5.3):
 * `round(height / 11.69)`, clamped to {@link MIN_DPI}–{@link MAX_DPI}.
 */
export function estimateDpi(r: Raster): number {
  const dpi = Math.round(r.height / A4_HEIGHT_INCHES)
  return Math.min(MAX_DPI, Math.max(MIN_DPI, dpi))
}
