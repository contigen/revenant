/**
 * The adapter contract of `@revenant/ocr` (ocr-adapters Req 2).
 *
 * Every OCR adapter turns an encoded {@link OcrImage} into an
 * {@link OcrPage}. Its lines are structurally `RawLine`s of
 * `@revenant/repair` (Req 2.2), so a page feeds the repair engine directly.
 * {@link checkOcrPage} states the page contract (Req 2.3–2.5) as code, and
 * every failure is an {@link OcrAdapterError} with one of six kinds (Req 2.6).
 *
 * Browser-safe: this module imports nothing (Req 1.4).
 *
 * @packageDocumentation
 */

/** A pixel box with `x0 ≤ x1` and `y0 ≤ y1`. */
export interface Bbox {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
}

/** The encoded image formats an adapter accepts. */
export type OcrMediaType = 'image/png' | 'image/jpeg' | 'image/webp'

/** An encoded image given to {@link OcrAdapter.recognize}. */
export interface OcrImage {
  readonly bytes: Uint8Array
  readonly mediaType: OcrMediaType
}

/** One recognised line; structurally a `RawLine` of `@revenant/repair`. */
export interface OcrLine {
  /** The line's text, with no `\n` or `\r`. */
  readonly text: string
  /** One value from 0 to 1 per UTF-16 code unit of `text`. */
  readonly confidence: readonly number[]
  /** Where the line sits in the recognised image, or `null` without geometry. */
  readonly bbox: Bbox | null
}

/** The lines of one image, top to bottom, and the adapter that read them. */
export interface OcrPage {
  /** The id of the adapter that produced the lines. */
  readonly adapter: string
  readonly lines: readonly OcrLine[]
  /** The skew correction applied, in radians; 0 when none. */
  readonly rotationRadians: number
}

/** Per-call options of {@link OcrAdapter.recognize}; JSON-serialisable. */
export interface RecognizeOptions {
  /** A DPI hint, an integer from {@link MIN_DPI} to {@link MAX_DPI}. */
  readonly dpi?: number
}

/** A JSON value, as stored in a cache entry. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [k: string]: JsonValue }

/** An adapter's id and JSON configuration. It holds no secret. */
export interface AdapterIdentity {
  readonly id: string
  readonly config: JsonValue
}

/** One OCR engine behind the common interface. */
export interface OcrAdapter {
  readonly identity: AdapterIdentity
  /** Version strings of the engine, model and prompt behind the adapter. */
  provenance(): Readonly<Record<string, string>>
  recognize(image: OcrImage, options?: RecognizeOptions): Promise<OcrPage>
}

/** Why an adapter failed (Req 2.6). */
export type OcrErrorKind =
  | 'config'
  | 'decode'
  | 'engine'
  | 'http'
  | 'response'
  | 'cache-miss'

/** Optional extras of an {@link OcrAdapterError}. */
export interface OcrAdapterErrorOptions {
  /** Facts about the failure, such as an HTTP status or a cache key. */
  readonly detail?: Readonly<Record<string, string | number>>
  /** The underlying error, when one was caught. */
  readonly cause?: unknown
}

/** The one error type every adapter rejects with (Req 2.6). */
export class OcrAdapterError extends Error {
  readonly kind: OcrErrorKind
  readonly detail?: Readonly<Record<string, string | number>>
  constructor(
    kind: OcrErrorKind,
    message: string,
    options: OcrAdapterErrorOptions = {},
  ) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause },
    )
    this.name = 'OcrAdapterError'
    this.kind = kind
    if (options.detail !== undefined) this.detail = options.detail
  }
}

/** The smallest accepted `dpi` hint. */
export const MIN_DPI = 70
/** The largest accepted `dpi` hint. */
export const MAX_DPI = 1200

/**
 * Returns the contract violations of a page (Req 2.3–2.5), one message per
 * violation naming the line index; empty for a conforming page.
 *
 * Checked per line: `confidence.length` equals `text.length`, every
 * confidence is a finite number from 0 to 1, `text` holds no `\n` or `\r`,
 * and a non-null bbox has `x0 ≤ x1` and `y0 ≤ y1`. When every line has a
 * bbox, each line's `y0` must be at least the previous line's `y0`.
 */
export function checkOcrPage(page: OcrPage): string[] {
  const violations: string[] = []
  page.lines.forEach((line, i) => {
    if (line.confidence.length !== line.text.length) {
      violations.push(
        `line ${i}: confidence length ${line.confidence.length} differs from text length ${line.text.length}`,
      )
    }
    line.confidence.forEach((c, j) => {
      if (!Number.isFinite(c) || c < 0 || c > 1) {
        violations.push(
          `line ${i}: confidence at index ${j} is ${String(c)}, not a finite number from 0 to 1`,
        )
      }
    })
    if (/[\n\r]/.test(line.text)) {
      violations.push(`line ${i}: text holds a line break`)
    }
    const box = line.bbox
    if (box !== null && !(box.x0 <= box.x1 && box.y0 <= box.y1)) {
      violations.push(
        `line ${i}: bbox (${box.x0}, ${box.y0}, ${box.x1}, ${box.y1}) does not have x0 <= x1 and y0 <= y1`,
      )
    }
  })
  const boxes = page.lines.map(line => line.bbox)
  if (boxes.every(box => box !== null)) {
    for (let i = 1; i < boxes.length; i++) {
      const prev = boxes[i - 1]!
      const box = boxes[i]!
      if (!(box.y0 >= prev.y0)) {
        violations.push(
          `line ${i}: y0 ${box.y0} is above the previous line's y0 ${prev.y0} (not in reading order)`,
        )
      }
    }
  }
  return violations
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff]
/** `RIFF` at offset 0 and `WEBP` at offset 8; offsets 4–7 hold the size. */
const RIFF = [0x52, 0x49, 0x46, 0x46]
const WEBP = [0x57, 0x45, 0x42, 0x50]

function hasAt(
  bytes: Uint8Array,
  offset: number,
  signature: readonly number[],
): boolean {
  if (bytes.length < offset + signature.length) return false
  return signature.every((b, i) => bytes[offset + i] === b)
}

/**
 * Returns the media type from the file signature (Req 2.7): PNG, JPEG or
 * WebP, or `null` for any other or truncated bytes.
 */
export function sniffMediaType(bytes: Uint8Array): OcrMediaType | null {
  if (hasAt(bytes, 0, PNG_SIGNATURE)) return 'image/png'
  if (hasAt(bytes, 0, JPEG_SIGNATURE)) return 'image/jpeg'
  if (hasAt(bytes, 0, RIFF) && hasAt(bytes, 8, WEBP)) return 'image/webp'
  return null
}

/**
 * Throws an {@link OcrAdapterError} of kind `config` unless `dpi` is absent
 * or an integer from {@link MIN_DPI} to {@link MAX_DPI}.
 */
export function validateRecognizeOptions(options: RecognizeOptions = {}): void {
  const dpi: unknown = options.dpi
  if (dpi === undefined) return
  if (
    typeof dpi !== 'number' ||
    !Number.isInteger(dpi) ||
    dpi < MIN_DPI ||
    dpi > MAX_DPI
  ) {
    throw new OcrAdapterError(
      'config',
      `dpi must be an integer from ${MIN_DPI} to ${MAX_DPI}; got ${String(dpi)}`,
      { detail: { dpi: typeof dpi === 'number' ? dpi : String(dpi) } },
    )
  }
}
