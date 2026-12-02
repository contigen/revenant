/**
 * Example tests for the `compute-c64-proofreader-2` plugin: its shape, the
 * Listing_Layout, and the checksum input errors (Req 2.1, 2.8, 5.2).
 *
 * The plugin is imported through the package root (`@revenant/dialects`
 * self-reference), so these tests also check the barrel (Req 1.7). No
 * expected code is written by hand: codes come from `checksum` itself.
 */
import { computeC64Proofreader2 as plugin } from '@revenant/dialects'
import * as barrel from '@revenant/dialects'
import { crunch } from '@revenant/core'
import { describe, expect, it } from 'vitest'
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  ChecksumInputError,
  checksum,
} from '../checksum'
import { CONFUSION_SETS } from '../confusion-sets'
import { computeC64Proofreader2 } from '../index'

/** Calls `fn`, expects it to throw a ChecksumInputError, and returns it. */
function catchInputError(fn: () => unknown): ChecksumInputError {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(ChecksumInputError)
    return error as ChecksumInputError
  }
  throw new Error('expected a ChecksumInputError, but nothing was thrown')
}

describe('@revenant/dialects barrel', () => {
  it('re-exports the dialect module’s plugin value and the registry, and nothing else', () => {
    expect(plugin).toBe(computeC64Proofreader2)
    expect(Object.keys(barrel).sort()).toEqual([
      'DIALECTS',
      'computeC64Proofreader2',
      'findDialect',
    ])
  })
})

describe('computeC64Proofreader2 shape', () => {
  it('has the dialect id and the c64 emulator profile', () => {
    expect(plugin.id).toBe('compute-c64-proofreader-2')
    expect(plugin.emulatorProfile).toBe('c64')
  })

  it('uses the non-empty code alphabet and the confusion sets of this dialect', () => {
    expect(plugin.codeAlphabet.length).toBeGreaterThan(0)
    expect(plugin.codeAlphabet).toBe(CODE_ALPHABET)
    expect(plugin.confusionSets).toBe(CONFUSION_SETS)
  })

  it('delegates checksum and tokenize', () => {
    expect(plugin.checksum).toBe(checksum)
    expect(Array.from(plugin.tokenize('PRINT "HI"'))).toEqual(
      Array.from(crunch('PRINT "HI"')),
    )
  })
})

describe('Listing_Layout parsing', () => {
  it('parses `<line number> <program text> <code>` with the final token as the code', () => {
    const lineNo = 120
    // `AB` is made of code-alphabet letters, but only the final token is the code.
    const text = 'PRINT "SCORE:";S: GOTO AB'
    const code = checksum(lineNo, text)
    expect(code).toHaveLength(CODE_LENGTH)

    expect(plugin.parseListingLine(`${lineNo} ${text} ${code}`)).toEqual({
      lineNo,
      text,
      code,
    })
  })

  it('accepts wider whitespace before the code column', () => {
    const code = checksum(10, 'END')
    expect(plugin.parseListingLine(`10 END     ${code}`)).toEqual({
      lineNo: 10,
      text: 'END',
      code,
    })
  })

  it('returns null when the final token is not a code of this dialect', () => {
    // No code column at all.
    expect(plugin.parseListingLine('10 PRINT')).toBeNull()
    // `I` and `O` are not in the alphabet.
    expect(plugin.parseListingLine('10 PRINT IO')).toBeNull()
    // Lowercase letters are not code letters.
    expect(plugin.parseListingLine('10 PRINT ab')).toBeNull()
  })
})

describe('checksum input errors', () => {
  it.each([-1, 64000])(
    'rejects line number %i with line-number-range',
    lineNo => {
      const error = catchInputError(() => plugin.checksum(lineNo, 'PRINT'))
      expect(error.kind).toBe('line-number-range')
      expect(error.lineNo).toBe(lineNo)
    },
  )

  it('accepts the boundary line numbers 0 and 63999', () => {
    expect(plugin.checksum(0, 'PRINT')).toHaveLength(CODE_LENGTH)
    expect(plugin.checksum(63999, 'PRINT')).toHaveLength(CODE_LENGTH)
  })

  it('rejects a lowercase character with charset, its offset and code point', () => {
    const error = catchInputError(() => plugin.checksum(10, 'PRINT a'))
    expect(error.kind).toBe('charset')
    expect(error.offset).toBe(6)
    expect(error.codePoint).toBe(0x61)
  })

  it('rejects a control character with charset, its offset and code point', () => {
    const error = catchInputError(() => plugin.checksum(10, 'A\u0007B'))
    expect(error.kind).toBe('charset')
    expect(error.offset).toBe(1)
    expect(error.codePoint).toBe(0x07)
  })
})
