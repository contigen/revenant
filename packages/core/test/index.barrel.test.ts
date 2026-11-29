/**
 * Runtime checks on the `@revenant/core` barrel (Req 1.6, 2.5, 9.3): every
 * public value is re-exported, and internal helpers are not.
 */
import { describe, expect, it } from 'vitest'
import * as core from '../src/index'

describe('index barrel', () => {
  it('re-exports the public functions and classes', () => {
    const callables = [
      'placeholder',
      'crunch',
      'CharsetError',
      'detokenize',
      'assemblePrg',
      'PrgAssemblyError',
      'parsePrg',
      'PrgParseError',
      'parseListingLine',
      'ListingParserConfigError',
      'lint',
      'lintOk',
    ] as const
    for (const name of callables) {
      expect(typeof core[name], name).toBe('function')
    }
  })

  it('re-exports the public constants', () => {
    expect(core.TOKEN_TABLE).toHaveLength(76)
    expect(core.KEYWORD_BY_BYTE.get(0x80)).toBe('END')
    expect(core.PI_TEXT).toBe('\u03C0')
    expect(core.MVP_CHARSET_MIN).toBe(0x20)
    expect(core.MVP_CHARSET_MAX).toBe(0x5f)
    expect(core.LOAD_ADDRESS).toBe(0x0801)
    expect(core.CATEGORY_ORDER.length).toBeGreaterThan(0)
    for (const category of core.CATEGORY_ORDER) {
      expect(['error', 'warning']).toContain(core.SEVERITY_BY_CATEGORY[category])
    }
  })

  it('does not expose internal helpers', () => {
    for (const name of ['crunchWithMap', 'CrunchState', 'KEYWORDS_BY_FIRST_CHAR', 'makeIssue']) {
      expect(name in core, name).toBe(false)
    }
  })
})
