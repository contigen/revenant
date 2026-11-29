/**
 * Example tests for PRG assembly and parsing (Req 6, Req 7, Req 11.6).
 * Properties live in `properties/p08`–`p14`.
 */
import { describe, expect, it } from 'vitest'
import {
  assemblePrg,
  LOAD_ADDRESS,
  parsePrg,
  PrgAssemblyError,
  PrgParseError,
  type PrgLine,
} from '../src/prg'

/** Build a byte array from byte values. */
const bytes = (...values: number[]): Uint8Array => new Uint8Array(values)

/** Run `fn` and return the `PrgAssemblyError` it throws. */
function catchAssemblyError(fn: () => unknown): PrgAssemblyError {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(PrgAssemblyError)
    return error as PrgAssemblyError
  }
  throw new Error('expected PrgAssemblyError')
}

/** Run `fn` and return the `PrgParseError` it throws. */
function catchParseError(fn: () => unknown): PrgParseError {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(PrgParseError)
    return error as PrgParseError
  }
  throw new Error('expected PrgParseError')
}

const EMPTY_IMAGE = bytes(0x01, 0x08, 0x00, 0x00)

// 10 PRINT, loaded at $0801. link = $0801 + 5 + 1 = $0807; line 10 = $000A.
const ONE_LINE = bytes(0x01, 0x08, 0x07, 0x08, 0x0a, 0x00, 0x99, 0x00, 0x00, 0x00)

// 10 PRINT : 20 (empty body), loaded at $0801.
// Record 1 at offset 2 (link $0807), record 2 at offset 8 (link $080C),
// terminating link at offset 13.
const TWO_LINES = bytes(
  0x01, 0x08,
  0x07, 0x08, 0x0a, 0x00, 0x99, 0x00,
  0x0c, 0x08, 0x14, 0x00, 0x00,
  0x00, 0x00,
)

describe('empty program (Req 6.8, 11.6)', () => {
  it('assembles zero lines to $01 $08 $00 $00', () => {
    expect(assemblePrg([])).toEqual(EMPTY_IMAGE)
  })

  it('parses $01 $08 $00 $00 to zero lines without error or warnings', () => {
    expect(parsePrg(EMPTY_IMAGE)).toEqual({
      loadAddress: 0x0801,
      lines: [],
      trailingBytes: 0,
      warnings: [],
    })
  })
})

describe('assemblePrg: hand-checked images (Req 6.1–6.4)', () => {
  it('uses $0801 as the load address', () => {
    expect(LOAD_ADDRESS).toBe(0x0801)
  })

  it('assembles 10 PRINT', () => {
    expect(assemblePrg([{ lineNo: 10, body: bytes(0x99) }])).toEqual(ONE_LINE)
  })

  it('assembles 10 PRINT : 20 with an empty second body', () => {
    expect(
      assemblePrg([
        { lineNo: 10, body: bytes(0x99) },
        { lineNo: 20, body: bytes() },
      ]),
    ).toEqual(TWO_LINES)
  })

  it('writes line numbers little-endian, including 0 and 63999', () => {
    // 63999 = $F9FF. Record 1 at $0801 (link $0806), record 2 at $0806 (link $080B).
    expect(
      assemblePrg([
        { lineNo: 0, body: bytes() },
        { lineNo: 63999, body: bytes() },
      ]),
    ).toEqual(
      bytes(0x01, 0x08, 0x06, 0x08, 0x00, 0x00, 0x00, 0x0b, 0x08, 0xff, 0xf9, 0x00, 0x00, 0x00),
    )
  })

  it('keeps a body longer than 88 bytes whole (Req 6.3)', () => {
    const body = Uint8Array.from({ length: 200 }, (_, i) => (i % 255) + 1)
    const image = assemblePrg([{ lineNo: 1, body }])
    expect(image.length).toBe(4 + 5 + 200)
    // link = $0801 + 5 + 200 = $08CE
    expect(Array.from(image.subarray(0, 6))).toEqual([0x01, 0x08, 0xce, 0x08, 0x01, 0x00])
    expect(image.subarray(6, 206)).toEqual(body)
    expect(Array.from(image.subarray(206))).toEqual([0x00, 0x00, 0x00])
    expect(parsePrg(image).lines).toEqual([{ lineNo: 1, body }])
  })

  it('does not mutate its inputs', () => {
    const body = bytes(0x99, 0x22)
    const lines: PrgLine[] = [{ lineNo: 1, body }]
    assemblePrg(lines)
    expect(lines).toEqual([{ lineNo: 1, body: bytes(0x99, 0x22) }])
  })
})

describe('assemblePrg: errors (Req 6.5–6.7, 6.9)', () => {
  it.each([-1, 64000, 1.5, Number.NaN])('rejects line number %s as range (Req 6.5)', (lineNo) => {
    const error = catchAssemblyError(() =>
      assemblePrg([
        { lineNo: 1, body: bytes() },
        { lineNo, body: bytes() },
      ]),
    )
    expect(error.kind).toBe('range')
    expect(error.index).toBe(1)
    expect(error.lineNo).toBe(lineNo)
  })

  it('rejects a non-increasing line number (Req 6.6)', () => {
    const error = catchAssemblyError(() =>
      assemblePrg([
        { lineNo: 10, body: bytes() },
        { lineNo: 20, body: bytes() },
        { lineNo: 20, body: bytes() },
      ]),
    )
    expect(error.kind).toBe('nonincreasing')
    expect(error.index).toBe(2)
    expect(error.lineNo).toBe(20)
  })

  it('rejects $00 in a body with the offset of the first $00 (Req 6.7)', () => {
    const error = catchAssemblyError(() =>
      assemblePrg([{ lineNo: 5, body: bytes(0x41, 0x00, 0x42, 0x00) }]),
    )
    expect(error.kind).toBe('nul-in-body')
    expect(error.index).toBe(0)
    expect(error.lineNo).toBe(5)
    expect(error.bodyOffset).toBe(1)
  })

  it('checks range before nonincreasing before nul-in-body on the same line', () => {
    const lines = [
      { lineNo: 10, body: bytes() },
      { lineNo: -5, body: bytes(0x00) },
    ]
    expect(catchAssemblyError(() => assemblePrg(lines)).kind).toBe('range')
    lines[1] = { lineNo: 5, body: bytes(0x00) }
    expect(catchAssemblyError(() => assemblePrg(lines)).kind).toBe('nonincreasing')
  })

  it('accepts a 38913-byte image and rejects 38914 bytes as overflow (Req 6.9)', () => {
    // Length = 4 + 5 + body length.
    const fits = assemblePrg([{ lineNo: 1, body: new Uint8Array(38904).fill(0x41) }])
    expect(fits.length).toBe(38913)

    const terminatorOver = catchAssemblyError(() =>
      assemblePrg([{ lineNo: 1, body: new Uint8Array(38905).fill(0x41) }]),
    )
    expect(terminatorOver.kind).toBe('overflow')
    expect(terminatorOver.index).toBe(1)
    expect(terminatorOver.lineNo).toBeUndefined()
    expect(terminatorOver.message).toContain('exceeds the BASIC memory area')

    const recordOver = catchAssemblyError(() =>
      assemblePrg([
        { lineNo: 1, body: new Uint8Array(38907).fill(0x41) },
        { lineNo: 2, body: bytes() },
      ]),
    )
    expect(recordOver.kind).toBe('overflow')
    expect(recordOver.index).toBe(0)
    expect(recordOver.lineNo).toBe(1)
    expect(recordOver.message).toContain('exceeds the BASIC memory area')
  })

  it('reports validation errors before overflow', () => {
    const error = catchAssemblyError(() =>
      assemblePrg([
        { lineNo: 1, body: new Uint8Array(40000).fill(0x41) },
        { lineNo: 1, body: bytes() },
      ]),
    )
    expect(error.kind).toBe('nonincreasing')
  })
})

describe('parsePrg: hand-checked images (Req 7.1–7.3, 7.5)', () => {
  it('parses 10 PRINT', () => {
    expect(parsePrg(ONE_LINE)).toEqual({
      loadAddress: 0x0801,
      lines: [{ lineNo: 10, body: bytes(0x99) }],
      trailingBytes: 0,
      warnings: [],
    })
  })

  it('parses 10 PRINT : 20 with an empty second body', () => {
    expect(parsePrg(TWO_LINES)).toEqual({
      loadAddress: 0x0801,
      lines: [
        { lineNo: 10, body: bytes(0x99) },
        { lineNo: 20, body: bytes() },
      ],
      trailingBytes: 0,
      warnings: [],
    })
  })

  it('returns body copies that do not alias the image', () => {
    const image = TWO_LINES.slice()
    const { lines } = parsePrg(image)
    lines[0]!.body[0] = 0x41
    expect(image).toEqual(TWO_LINES)
  })

  it('counts bytes after the $0000 link (Req 7.3)', () => {
    const image = bytes(...TWO_LINES, 0xff, 0x00, 0x12)
    const result = parsePrg(image)
    expect(result.trailingBytes).toBe(3)
    expect(result.lines.map((l) => l.lineNo)).toEqual([10, 20])
    expect(result.warnings).toEqual([])
  })

  it('keeps stored line numbers above 63999 and out of order (Req 7.5)', () => {
    // Line 65535 then line 1; links are correct for load address $0801.
    const image = bytes(0x01, 0x08, 0x06, 0x08, 0xff, 0xff, 0x00, 0x0b, 0x08, 0x01, 0x00, 0x00, 0x00, 0x00)
    const result = parsePrg(image)
    expect(result.lines.map((l) => l.lineNo)).toEqual([65535, 1])
    expect(result.warnings).toEqual([])
  })
})

describe('parsePrg: warnings (Req 7.6, 7.7)', () => {
  it('warns on a non-standard load address and checks links against it', () => {
    // Load $C000: record at offset 2 ends at offset 8, so expected link is $C006.
    const image = bytes(0x00, 0xc0, 0x06, 0xc0, 0x0a, 0x00, 0x99, 0x00, 0x00, 0x00)
    const result = parsePrg(image)
    expect(result.loadAddress).toBe(0xc000)
    expect(result.lines).toEqual([{ lineNo: 10, body: bytes(0x99) }])
    expect(result.warnings).toEqual([{ kind: 'nonstandard-load-address', loadAddress: 0xc000 }])
  })

  it('lists the load-address warning before link mismatches', () => {
    // A $0801 image relabelled as $C000: every link is now off.
    const image = TWO_LINES.slice()
    image[0] = 0x00
    image[1] = 0xc0
    const result = parsePrg(image)
    expect(result.lines.map((l) => l.lineNo)).toEqual([10, 20])
    expect(result.warnings).toEqual([
      { kind: 'nonstandard-load-address', loadAddress: 0xc000 },
      { kind: 'link-mismatch', lineNo: 10, stored: 0x0807, expected: 0xc006 },
      { kind: 'link-mismatch', lineNo: 20, stored: 0x080c, expected: 0xc00b },
    ])
  })

  it('warns once per mismatched link and keeps walking sequentially (Req 7.2)', () => {
    const image = TWO_LINES.slice()
    image[2] = 0x34 // record 1 link $0834, expected $0807
    image[3] = 0x08
    image[8] = 0xff // record 2 link $FFFF, expected $080C
    image[9] = 0xff
    const result = parsePrg(image)
    expect(result.lines.map((l) => l.lineNo)).toEqual([10, 20])
    expect(result.warnings).toEqual([
      { kind: 'link-mismatch', lineNo: 10, stored: 0x0834, expected: 0x0807 },
      { kind: 'link-mismatch', lineNo: 20, stored: 0xffff, expected: 0x080c },
    ])
  })

  it('wraps the expected link modulo $10000', () => {
    // Load $FFFE: record ends at offset 7, expected (0xFFFE + 5) & 0xFFFF = $0003.
    const image = bytes(0xfe, 0xff, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00)
    expect(parsePrg(image).warnings).toEqual([
      { kind: 'nonstandard-load-address', loadAddress: 0xfffe },
    ])
  })
})

describe('parsePrg: truncation errors (Req 7.4)', () => {
  it.each([
    // [image length, kind, offset]
    [0, 'short-image', 0],
    [1, 'short-image', 0],
    [2, 'link-cutoff', 2],
    [3, 'link-cutoff', 2],
    [4, 'lineno-cutoff', 4],
    [5, 'lineno-cutoff', 4],
    [6, 'unterminated-body', 6],
    [7, 'unterminated-body', 6],
    [8, 'link-cutoff', 8],
    [11, 'lineno-cutoff', 10],
    [12, 'unterminated-body', 12],
    [13, 'link-cutoff', 13],
    [14, 'link-cutoff', 13],
  ] as const)('truncated to %i bytes throws %s at offset %i', (length, kind, offset) => {
    const error = catchParseError(() => parsePrg(TWO_LINES.subarray(0, length)))
    expect(error.kind).toBe(kind)
    expect(error.offset).toBe(offset)
  })
})
