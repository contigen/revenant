/**
 * Example tests for the confusion-sets data file (Requirements 4.2 and, for
 * the repair-loop O/D and O/Q pairs, 15.1).
 */
import { describe, expect, it } from 'vitest'
import { CONFUSION_SETS } from '../confusion-sets'

/** The starter mappings from Req 4.2. */
const STARTER: Record<string, string[]> = {
  '0': ['O', 'D', 'Q'],
  '1': ['I', 'l', '|', '7'],
  '5': ['S'],
  '8': ['B'],
  '2': ['Z'],
  '6': ['G'],
  ',': ['.', ';'],
  ':': [';'],
  '"': ["'"],
}

describe('CONFUSION_SETS', () => {
  it.each(Object.entries(STARTER))('maps %j to at least %j', (key, members) => {
    expect(CONFUSION_SETS[key]).toBeDefined()
    expect(CONFUSION_SETS[key]).toEqual(expect.arrayContaining(members))
  })

  it('pairs O with D and Q in both directions (Req 15.1)', () => {
    expect(CONFUSION_SETS['O']).toEqual(expect.arrayContaining(['D', 'Q']))
    expect(CONFUSION_SETS['D']).toContain('O')
    expect(CONFUSION_SETS['Q']).toContain('O')
  })

  it('has an array of single characters as every value', () => {
    for (const [key, members] of Object.entries(CONFUSION_SETS)) {
      expect(Array.isArray(members), key).toBe(true)
      for (const m of members) {
        expect(typeof m, key).toBe('string')
        expect(m.length, key).toBeGreaterThan(0)
      }
    }
  })

  it('never maps a key to itself', () => {
    for (const [key, members] of Object.entries(CONFUSION_SETS)) {
      expect(members, key).not.toContain(key)
    }
  })

  it('has no duplicate members in any set', () => {
    for (const [key, members] of Object.entries(CONFUSION_SETS)) {
      expect(new Set(members).size, key).toBe(members.length)
    }
  })

  it('is symmetric: b in set(a) implies a in set(b)', () => {
    for (const [key, members] of Object.entries(CONFUSION_SETS)) {
      for (const m of members) {
        expect(CONFUSION_SETS[m], `${key} -> ${m}`).toContain(key)
      }
    }
  })

  it('is frozen, including every set', () => {
    expect(Object.isFrozen(CONFUSION_SETS)).toBe(true)
    for (const members of Object.values(CONFUSION_SETS)) {
      expect(Object.isFrozen(members)).toBe(true)
    }
  })
})
