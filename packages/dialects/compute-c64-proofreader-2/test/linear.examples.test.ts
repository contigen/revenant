/**
 * Example tests for the `compute-c64-proofreader-2` linear checksum
 * (repair-loop Req 8.2, 8.3, 8.4).
 *
 * Expected totals and codes are the worked examples of `docs/algorithm.md`;
 * weights follow its 1-based counted positions. Each line is Revenant's own
 * text, not a magazine listing.
 */
import { describe, expect, it } from 'vitest'
import { ChecksumInputError, checksum } from '../checksum'
import { LINEAR_CHECKSUM } from '../linear'

const { analyse, codeOf, modulus } = LINEAR_CHECKSUM

describe('linear checksum: docs/algorithm.md worked examples', () => {
  // Total 4168 ($1048), $48 XOR $10 = $58, low nibble 8 -> J, high nibble 5 -> F.
  it('10 PRINT "HI" has total 4168 and code JF', () => {
    const { total } = analyse(10, 'PRINT "HI"')
    expect(total).toBe(4168)
    expect(codeOf(total)).toBe('JF')
  })

  // The total wraps four times and ends at 16458 ($404A) -> MA.
  it('9000 REM followed by 70 Zs wraps to total 16458 and code MA', () => {
    const { total } = analyse(9000, 'REM ' + 'Z'.repeat(70))
    expect(total).toBe(16458)
    expect(codeOf(total)).toBe('MA')
  })
})

describe('linear checksum: weights', () => {
  it('gives counted positions after the line-number digits, 0 for a skipped space', () => {
    // Digits 1 and 0 take positions 1 and 2.
    expect(analyse(10, 'PRINT "HI"').weights).toEqual([3, 4, 5, 6, 7, 0, 8, 9, 10, 11])
  })

  it('counts a space inside quotes and gives trailing spaces weight 0', () => {
    // Line 7 has one digit (position 1). The trailing spaces after the
    // unclosed quote are dropped by the screen editor, so they weigh 0.
    expect(analyse(7, 'A"B C"D "E  ').weights).toEqual([2, 3, 4, 5, 6, 7, 8, 0, 9, 10, 0, 0])
  })

  it('returns one weight per UTF-16 code unit, none for empty text', () => {
    expect(analyse(0, '').weights).toEqual([])
    expect(codeOf(analyse(0, '').total)).toBe(checksum(0, ''))
  })
})

describe('linear checksum: incremental update', () => {
  it('a single non-structural substitution moves the total by (new - old) x weight', () => {
    // `I` (73) at index 8 has weight 10; `O` is 79.
    const base = analyse(10, 'PRINT "HI"')
    const updated = (base.total + (79 - 73) * (base.weights[8] ?? 0)) % modulus
    expect(updated).toBe(analyse(10, 'PRINT "HO"').total)
    expect(codeOf(updated)).toBe(checksum(10, 'PRINT "HO"'))
  })

  it('codeOf reduces an unreduced or negative total modulo 65536', () => {
    expect(codeOf(4168 + modulus)).toBe('JF')
    expect(codeOf(4168 - modulus)).toBe('JF')
    expect(() => codeOf(0.5)).toThrow(RangeError)
  })
})

describe('linear checksum: input errors match checksum', () => {
  it.each([-1, 64000, 1.5])('rejects line number %d', (lineNo) => {
    expect(() => analyse(lineNo, 'PRINT')).toThrow(ChecksumInputError)
  })

  it('rejects a character outside MVP_Charset', () => {
    expect(() => analyse(10, 'PRINT a')).toThrow(ChecksumInputError)
  })
})
