/**
 * PRG image assembly and parsing.
 *
 * A PRG image is a 2-byte little-endian Load_Address followed by the program
 * bytes as they sit in C64 memory. A BASIC program is a chain of Line_Records,
 * each `link(2) lineNo(2) body(n) $00`, ending with a `$0000` link.
 *
 * @packageDocumentation
 */

/** Standard BASIC program start on the C64, `$0801` (Req 6.1). */
export const LOAD_ADDRESS = 0x0801

/** Highest line number the C64 accepts when entering a line (Req 6.5). */
const MAX_LINE_NO = 63999

/**
 * Longest image the assembler will produce, including the 2-byte
 * Load_Address. Byte offset `k` lands at address `LOAD_ADDRESS + k - 2`, so a
 * 38913-byte image ends exactly at `$9FFF`, the top of the BASIC area
 * (Req 6.9).
 */
const MAX_IMAGE_LENGTH = 0x9fff - LOAD_ADDRESS + 3

/** Bytes of framing per Line_Record: link (2), line number (2), `$00` (1). */
const RECORD_OVERHEAD = 5

/** One tokenized program line to assemble. */
export interface PrgLine {
  /** Line number; must be an integer in 0–63999. */
  readonly lineNo: number
  /** Token bytes of the line body, without line number or terminator. */
  readonly body: Uint8Array
}

/** Reason an {@link assemblePrg} call was rejected. */
export type PrgAssemblyErrorKind =
  | 'range'
  | 'nonincreasing'
  | 'nul-in-body'
  | 'overflow'

/**
 * Thrown by {@link assemblePrg} when the input cannot form a valid PRG image.
 * No image is returned when this is thrown.
 */
export class PrgAssemblyError extends Error {
  /**
   * - `range`: `lineNo` is not an integer in 0–63999 (Req 6.5).
   * - `nonincreasing`: `lineNo` is ≤ the previous line's number (Req 6.6).
   * - `nul-in-body`: the body contains a `$00` byte (Req 6.7).
   * - `overflow`: the image would extend above `$9FFF` (Req 6.9).
   */
  readonly kind: PrgAssemblyErrorKind

  /**
   * 0-based input index of the offending line. For `overflow` this is the
   * index of the first line whose record would end above `$9FFF`, or
   * `lines.length` when every record fits and only the terminating `$0000`
   * link does not.
   */
  readonly index: number

  /**
   * Line number of the offending line. Set for `range`, `nonincreasing` and
   * `nul-in-body`; set for `overflow` when `index` names a line.
   */
  readonly lineNo?: number

  /** For `nul-in-body` only: offset of the first `$00` in the body. */
  readonly bodyOffset?: number

  constructor(
    kind: PrgAssemblyErrorKind,
    index: number,
    message: string,
    details: { lineNo?: number; bodyOffset?: number } = {},
  ) {
    super(message)
    this.name = 'PrgAssemblyError'
    this.kind = kind
    this.index = index
    if (details.lineNo !== undefined) this.lineNo = details.lineNo
    if (details.bodyOffset !== undefined) this.bodyOffset = details.bodyOffset
  }
}

/**
 * Checks every line in input order and throws for the first offending one.
 * For each line the checks run as `range`, then `nonincreasing` (against the
 * previous line, which has already passed all checks), then `nul-in-body`.
 */
function validateLines(lines: readonly PrgLine[]): void {
  let previous: number | undefined
  lines.forEach(({ lineNo, body }, index) => {
    if (!Number.isInteger(lineNo) || lineNo < 0 || lineNo > MAX_LINE_NO) {
      throw new PrgAssemblyError(
        'range',
        index,
        `Line ${index}: line number ${lineNo} is not an integer in 0-${MAX_LINE_NO}`,
        { lineNo },
      )
    }
    if (previous !== undefined && lineNo <= previous) {
      throw new PrgAssemblyError(
        'nonincreasing',
        index,
        `Line ${index}: line number ${lineNo} is not greater than previous line number ${previous}`,
        { lineNo },
      )
    }
    const bodyOffset = body.indexOf(0)
    if (bodyOffset !== -1) {
      throw new PrgAssemblyError(
        'nul-in-body',
        index,
        `Line ${index} (line number ${lineNo}): body contains $00 at offset ${bodyOffset}`,
        { lineNo, bodyOffset },
      )
    }
    previous = lineNo
  })
}

/**
 * Returns the image length `2 + Σ(5 + Lj) + 2`, or throws `overflow` if that
 * exceeds {@link MAX_IMAGE_LENGTH}.
 */
function checkedImageLength(lines: readonly PrgLine[]): number {
  let recordsEnd = 2
  for (const [index, { lineNo, body }] of lines.entries()) {
    recordsEnd += RECORD_OVERHEAD + body.length
    if (recordsEnd > MAX_IMAGE_LENGTH) {
      throw new PrgAssemblyError(
        'overflow',
        index,
        `Line ${index} (line number ${lineNo}) would end above $9FFF; the program exceeds the BASIC memory area`,
        { lineNo },
      )
    }
  }
  const length = recordsEnd + 2
  if (length > MAX_IMAGE_LENGTH) {
    throw new PrgAssemblyError(
      'overflow',
      lines.length,
      'The terminating $0000 link would end above $9FFF; the program exceeds the BASIC memory area',
    )
  }
  return length
}

/**
 * Assembles tokenized lines into a PRG image loaded at `$0801`.
 *
 * The image is `$01 $08`, then one Line_Record per line in input order
 * (link pointer = record start address + 5 + body length, line number
 * little-endian, body verbatim, `$00`), then `$00 $00`. Its length is
 * `4 + Σ(5 + body length)`; zero lines give `$01 $08 $00 $00` (Req 6.1–6.4,
 * 6.8).
 *
 * All lines are validated before the total length is checked, and nothing is
 * emitted until both pass. The inputs are not modified.
 *
 * @throws {@link PrgAssemblyError} for the first offending line in input
 * order, checking `range`, `nonincreasing` and `nul-in-body` in that order
 * per line (Req 6.5–6.7); then `overflow` if the image would exceed 38913
 * bytes (Req 6.9).
 */
export function assemblePrg(lines: readonly PrgLine[]): Uint8Array {
  validateLines(lines)
  const image = new Uint8Array(checkedImageLength(lines))

  image[0] = LOAD_ADDRESS & 0xff
  image[1] = LOAD_ADDRESS >> 8
  let offset = 2
  for (const { lineNo, body } of lines) {
    const next = LOAD_ADDRESS + offset - 2 + RECORD_OVERHEAD + body.length
    image[offset] = next & 0xff
    image[offset + 1] = next >> 8
    image[offset + 2] = lineNo & 0xff
    image[offset + 3] = lineNo >> 8
    image.set(body, offset + 4)
    // The record's $00 terminator is already zero in the fresh array.
    offset += RECORD_OVERHEAD + body.length
  }
  // The final $00 $00 link is likewise already zero.
  return image
}

/** One line read back from a PRG image by {@link parsePrg}. */
export interface ParsedPrgLine {
  /** Stored line number, 0–65535, exactly as found in the image (Req 7.5). */
  lineNo: number
  /**
   * Body bytes without the `$00` terminator; zero bytes for an empty body.
   * This is a copy, so it does not alias the input image.
   */
  body: Uint8Array
}

/**
 * Non-fatal finding from {@link parsePrg}; parsing continues past it.
 *
 * - `nonstandard-load-address`: the Load_Address is not `$0801`; `loadAddress`
 *   holds the stored value (Req 7.6).
 * - `link-mismatch`: a record's stored link differs from the address of the
 *   byte after its `$00` terminator; `lineNo`, `stored` and `expected` are set
 *   (Req 7.7).
 */
export interface PrgParseWarning {
  kind: 'nonstandard-load-address' | 'link-mismatch'
  /** For `link-mismatch`: line number of the mismatched record. */
  lineNo?: number
  /** For `link-mismatch`: the Link_Pointer stored in the record. */
  stored?: number
  /** For `link-mismatch`: `(loadAddress + nextOffset − 2) mod $10000`. */
  expected?: number
  /** For `nonstandard-load-address`: the stored Load_Address. */
  loadAddress?: number
}

/** Result of a successful {@link parsePrg} call. */
export interface PrgParseResult {
  /** Little-endian value of bytes 0–1, any value `$0000`–`$FFFF` (Req 7.1). */
  loadAddress: number
  /** Lines in image order (Req 7.5). */
  lines: ParsedPrgLine[]
  /** Count of unparsed bytes after the `$0000` link; 0 if it ends the image (Req 7.3). */
  trailingBytes: number
  /**
   * The `nonstandard-load-address` warning first if present, then one
   * `link-mismatch` warning per mismatched record in image order.
   */
  warnings: PrgParseWarning[]
}

/** Truncation case reported by {@link PrgParseError}. */
export type PrgParseErrorKind =
  | 'short-image'
  | 'link-cutoff'
  | 'lineno-cutoff'
  | 'unterminated-body'

/**
 * Thrown by {@link parsePrg} when the image ends before a `$0000` link is
 * read (Req 7.4). No lines are returned when this is thrown.
 */
export class PrgParseError extends Error {
  /**
   * - `short-image`: fewer than 2 bytes, so no Load_Address.
   * - `link-cutoff`: fewer than 2 bytes remain where a Link_Pointer starts
   *   (including the terminating link).
   * - `lineno-cutoff`: fewer than 2 bytes remain after a non-zero link.
   * - `unterminated-body`: no `$00` between the body start and image end.
   */
  readonly kind: PrgParseErrorKind

  /**
   * 0-based offset where reading stopped: the start of the field that could
   * not be read in full.
   *
   * - `short-image`: 0 (the Load_Address).
   * - `link-cutoff`: the record start `r`, where the link begins.
   * - `lineno-cutoff`: `r + 2`, where the line number begins.
   * - `unterminated-body`: `r + 4`, where the body begins.
   */
  readonly offset: number

  constructor(kind: PrgParseErrorKind, offset: number, message: string) {
    super(message)
    this.name = 'PrgParseError'
    this.kind = kind
    this.offset = offset
  }
}

/** Little-endian 16-bit word at `offset`; the caller checks bounds. */
function readWord(image: Uint8Array, offset: number): number {
  return image[offset]! | (image[offset + 1]! << 8)
}

/**
 * Parses a PRG image into its BASIC lines.
 *
 * Reads the Load_Address from bytes 0–1, then walks Line_Records from offset
 * 2, each starting right after the previous record's `$00`. Stored links are
 * not followed; they are only compared with the expected address of the next
 * record. A `$0000` link ends the program and any bytes after it are counted
 * in `trailingBytes`. Line numbers are returned as stored, with no range
 * check, reordering or deduplication. The input is not modified.
 *
 * @throws {@link PrgParseError} when the image ends before a `$0000` link;
 * see {@link PrgParseError.offset} for where each case is reported.
 */
export function parsePrg(image: Uint8Array): PrgParseResult {
  if (image.length < 2) {
    throw new PrgParseError(
      'short-image',
      0,
      `Image is ${image.length} byte(s); at least 2 are needed for the load address`,
    )
  }
  const loadAddress = readWord(image, 0)
  const lines: ParsedPrgLine[] = []
  const warnings: PrgParseWarning[] = []
  if (loadAddress !== LOAD_ADDRESS) {
    warnings.push({ kind: 'nonstandard-load-address', loadAddress })
  }

  let offset = 2
  for (;;) {
    if (offset + 2 > image.length) {
      throw new PrgParseError(
        'link-cutoff',
        offset,
        `Image ends inside the link pointer at offset ${offset}`,
      )
    }
    const stored = readWord(image, offset)
    if (stored === 0) {
      return {
        loadAddress,
        lines,
        trailingBytes: image.length - (offset + 2),
        warnings,
      }
    }
    if (offset + 4 > image.length) {
      throw new PrgParseError(
        'lineno-cutoff',
        offset + 2,
        `Image ends inside the line number at offset ${offset + 2}`,
      )
    }
    const lineNo = readWord(image, offset + 2)
    const bodyStart = offset + 4
    const terminator = image.indexOf(0, bodyStart)
    if (terminator === -1) {
      throw new PrgParseError(
        'unterminated-body',
        bodyStart,
        `Line ${lineNo}: body at offset ${bodyStart} has no $00 terminator`,
      )
    }
    lines.push({ lineNo, body: image.slice(bodyStart, terminator) })

    const nextOffset = terminator + 1
    const expected = (loadAddress + nextOffset - 2) & 0xffff
    if (stored !== expected) {
      warnings.push({ kind: 'link-mismatch', lineNo, stored, expected })
    }
    offset = nextOffset
  }
}
