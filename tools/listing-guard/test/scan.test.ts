/**
 * Unit tests for the Guard_Scanner's line and path classifiers and its
 * constants, plus sanity checks on the shared generators
 * (design.md "Testing Strategy"; Req 10.1, 10.2, 10.4, 10.5, 10.7).
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  DUMP_THRESHOLD,
  EXCLUSIONS,
  EXEMPT_ROOTS,
  isByteDumpLine,
  isExemptPath,
  isListingLine,
  LISTING_THRESHOLD,
  MIN_BYTES_PER_LINE,
} from '../src/scan.ts'
import {
  byteDumpLine,
  exemptPath,
  listingLine,
  nonExemptPath,
  ordinaryLine,
} from './arbitraries.ts'

/** The first eight bytes of a typical C64 BASIC loader, as decimals. */
const EIGHT_BYTES = [169, 0, 141, 32, 208, 169, 1, 141]

describe('isListingLine', () => {
  it.each([
    '10 PRINT "HI" AB',
    '00010 GOTO 10 XYZ',
    '  20 POKE 53280,0 KP',
  ])('accepts the listing line %j', (line) => {
    expect(isListingLine(line)).toBe(true)
  })

  it('ignores trailing spaces, tabs and a CR', () => {
    expect(isListingLine('10 PRINT "HI" AB \t\r')).toBe(true)
  })

  it.each(['1. WHEN the guard', '10 apples', 'const a = 1', ''])(
    'rejects the non-listing line %j',
    (line) => {
      expect(isListingLine(line)).toBe(false)
    },
  )
})

describe('isByteDumpLine', () => {
  it.each([
    ['a DATA line of 8 decimal values', `DATA ${EIGHT_BYTES.join(',')}`],
    [
      'a numbered DATA line with a checksum code',
      `100 DATA ${EIGHT_BYTES.join(',')} QX`,
    ],
    [
      'an array literal of 8 0x values',
      '  0xa9, 0x00, 0x8d, 0x20, 0xd0, 0xa9, 0x01, 0x8d,',
    ],
    ['8 $ values', '$A9,$00,$8D,$20,$D0,$A9,$01,$8D'],
    ['a hex dump with an address', '0801  a9 00 8d 20 d0 a9 01 8d'],
    [
      'a VICE monitor dump with an ASCII column',
      '>C:0801  01 08 0b 08 0a 00 9e 32  ..',
    ],
    ['8 values with 255 at the boundary', 'DATA 255,0,141,32,208,169,1,141'],
  ])('accepts %s', (_name, line) => {
    expect(isByteDumpLine(line)).toBe(true)
  })

  it.each([
    ['a DATA line of 7 values', `DATA ${EIGHT_BYTES.slice(0, 7).join(',')}`],
    ['7 0x values', '0xa9, 0x00, 0x8d, 0x20, 0xd0, 0xa9, 0x01'],
    ['a hex dump of 7 bytes', '0801  a9 00 8d 20 d0 a9 01'],
    ['8 values with 256 at the boundary', 'DATA 256,0,141,32,208,169,1,141'],
    [
      'a line-number list above 255',
      '1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000',
    ],
    ['identifiers x1 to x8', 'x1, x2, x3, x4, x5, x6, x7, x8'],
  ])('rejects %s', (_name, line) => {
    expect(isByteDumpLine(line)).toBe(false)
  })

  it('splits a run at a value above 255', () => {
    // 4 bytes, 256, then 7 bytes: neither side reaches 8 consecutive bytes.
    expect(isByteDumpLine('1,2,3,4,256,5,6,7,8,9,10,11')).toBe(false)
    // 4 bytes, 256, then 8 bytes: the second side qualifies.
    expect(isByteDumpLine('1,2,3,4,256,5,6,7,8,9,10,11,12')).toBe(true)
  })
})

describe('isExemptPath', () => {
  it.each(['corpus/a.bas', './local/x', 'local\\x'])(
    'exempts %j',
    (path) => {
      expect(isExemptPath(path)).toBe(true)
    },
  )

  it.each(['corpusx/a', 'src/corpus/a', 'docs/local.md'])(
    'does not exempt %j',
    (path) => {
      expect(isExemptPath(path)).toBe(false)
    },
  )
})

describe('constants (Req 10.7)', () => {
  it('has the documented thresholds and exempt roots', () => {
    expect(LISTING_THRESHOLD).toBe(10)
    expect(DUMP_THRESHOLD).toBe(16)
    expect(MIN_BYTES_PER_LINE).toBe(8)
    expect(EXEMPT_ROOTS).toEqual(['corpus', 'local'])
  })

  it('has an empty exclusion list', () => {
    expect(EXCLUSIONS).toEqual([])
  })
})

describe('generator sanity', () => {
  it('2,000 ordinaryLine samples are neither a listing line nor a dump line', () => {
    fc.assert(
      fc.property(ordinaryLine, (line) => {
        expect(isListingLine(line)).toBe(false)
        expect(isByteDumpLine(line)).toBe(false)
      }),
      { numRuns: 2000 },
    )
  })

  it('every listingLine is a listing line but not a dump line', () => {
    fc.assert(
      fc.property(listingLine, (line) => {
        expect(isListingLine(line)).toBe(true)
        expect(isByteDumpLine(line)).toBe(false)
      }),
      { numRuns: 2000 },
    )
  })

  it('every byteDumpLine is a dump line but not a listing line', () => {
    fc.assert(
      fc.property(byteDumpLine, (line) => {
        expect(isByteDumpLine(line)).toBe(true)
        expect(isListingLine(line)).toBe(false)
      }),
      { numRuns: 2000 },
    )
  })

  it('nonExemptPath is never exempt and exemptPath always is', () => {
    fc.assert(
      fc.property(nonExemptPath, exemptPath, (plain, exempt) => {
        expect(isExemptPath(plain)).toBe(false)
        expect(isExemptPath(exempt)).toBe(true)
      }),
      { numRuns: 500 },
    )
  })
})
