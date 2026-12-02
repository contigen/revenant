/**
 * Sanity checks for the shared arbitraries (tasks.md 3.4): the generators
 * produce what the property tests assume.
 */
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { lintOk } from '@revenant/core'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { formatRawLine } from '../src/split.ts'
import {
  MAX_TEXT_LENGTH,
  OPTION_MAX,
  confusedLine,
  optionSets,
  truthfulLine,
} from './arbitraries.ts'

describe('shared arbitraries', () => {
  it('truthfulLine yields checksummed, lint-clean, trimmed text', () => {
    fc.assert(
      fc.property(truthfulLine(), line => {
        expect(line.lineNo).toBeGreaterThanOrEqual(0)
        expect(line.lineNo).toBeLessThanOrEqual(63999)
        expect(line.text.length).toBeLessThanOrEqual(MAX_TEXT_LENGTH)
        expect(line.text).toBe(line.text.trim())
        expect(line.text).not.toMatch(/^[0-9]/)
        expect(lintOk(line.text)).toBe(true)
        expect(line.code).toBe(dialect.checksum(line.lineNo, line.text))
      }),
      { numRuns: 100 },
    )
  })

  it('confusedLine changes exactly e positions, each to a confusion member', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 }).chain(e => confusedLine(e).map(c => ({ e, c }))),
        ({ e, c }) => {
          const typed = formatRawLine(c.truth)
          expect(c.raw.text.length).toBe(typed.length)
          expect(c.changedIndices).toHaveLength(e)
          for (let i = 0; i < typed.length; i++) {
            const was = typed.charAt(i)
            const now = c.raw.text.charAt(i)
            if (c.changedIndices.includes(i)) {
              expect(dialect.confusionSets[was]).toContain(now)
            } else {
              expect(now).toBe(was)
            }
          }
        },
      ),
      { numRuns: 100 },
    )
  })

  it('optionSets yields small pages of distinct in-range options', () => {
    fc.assert(
      fc.property(optionSets, page => {
        expect(page.length).toBeLessThanOrEqual(6)
        for (const set of page) {
          expect(set.length).toBeLessThanOrEqual(3)
          expect(new Set(set).size).toBe(set.length)
          for (const n of set) expect(n).toBeLessThanOrEqual(OPTION_MAX)
        }
      }),
      { numRuns: 100 },
    )
  })
})
