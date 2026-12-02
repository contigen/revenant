/**
 * Example tests for the dialect registry: `findDialect` hit and miss, unique
 * ids, and a frozen `DIALECTS` list (typesetter-corpus Req 3.1, 3.2, 3.3).
 */
import { DIALECTS, computeC64Proofreader2, findDialect } from '@revenant/dialects'
import { describe, expect, it } from 'vitest'

describe('DIALECTS', () => {
  it('contains computeC64Proofreader2', () => {
    expect(DIALECTS).toContain(computeC64Proofreader2)
  })

  it('has no two dialects with the same id', () => {
    const ids = DIALECTS.map((dialect) => dialect.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('is frozen', () => {
    expect(Object.isFrozen(DIALECTS)).toBe(true)
  })
})

describe('findDialect', () => {
  it('returns the plugin whose id matches', () => {
    expect(findDialect('compute-c64-proofreader-2')).toBe(computeC64Proofreader2)
  })

  it('returns every registered dialect by its own id', () => {
    for (const dialect of DIALECTS) {
      expect(findDialect(dialect.id)).toBe(dialect)
    }
  })

  it.each([
    ['an unknown id', 'ahoy-c64'],
    ['the empty string', ''],
    ['the id in a different case', 'COMPUTE-C64-PROOFREADER-2'],
  ])('returns undefined for %s', (_label, id) => {
    expect(findDialect(id)).toBeUndefined()
  })
})
