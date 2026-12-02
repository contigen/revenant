// Feature: repair-loop, Property 5: Determinism and order independence.
// For all pages, `repairPage` returns deep-equal results when called twice,
// and when the dialect's Confusion_Sets keys and set members are supplied in
// a different order.
//
// **Validates: Requirements 5.5, 6.8, 14.5**
// - 5.5: Uncertain_Positions are ordered by raw index and Alternatives by
//   UTF-16 code unit, so the search does not depend on Confusion_Sets order.
// - 6.8: equal Raw_Lines, Dialects and options give deep-equal Line_Repairs.
// - 14.5: the property itself.
//
// Each run builds a page of 1-6 confused truthful lines, sorted by their true
// line number so the line numbers increase where the draw allows it. Some
// lines carry a confidence array, and the options vary the edit limit,
// Search_Budget (small budgets exercise the capped path) and confidence
// threshold. The page is repaired twice with the shipped plugin, then once
// with a copy of the plugin whose Confusion_Sets is a new plain object with
// the same mapping, its keys inserted in a shuffled order and each member
// list shuffled. (JavaScript lists integer-like keys such as '0' first in
// ascending order whatever the insertion order, so only the other keys
// actually move; member order is shuffled for every key.) All text is
// generated; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { DialectPlugin } from '@revenant/core'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { repairPage, type RepairOptions } from '../../src/repair.ts'
import type { RawLine } from '../../src/split.ts'
import { confusedLine } from '../arbitraries.ts'

const NUM_RUNS = 150
// Each run repairs a page three times. Alone this takes about 2 s, but under
// the parallel root `pnpm test` it passed Vitest's default 5 s per test.
const TIMEOUT_MS = 60_000

/** A confused line, optionally with a per-character confidence array. */
const pageLine = fc
  .integer({ min: 0, max: 2 })
  .chain(e => confusedLine(e, dialect))
  .chain(line =>
    fc
      .option(
        fc.array(
          fc.integer({ min: 0, max: 10 }).map(n => n / 10),
          {
            minLength: line.raw.text.length,
            maxLength: line.raw.text.length,
          },
        ),
        { nil: undefined },
      )
      .map(confidence => ({
        lineNo: line.truth.lineNo,
        raw: (confidence === undefined
          ? { text: line.raw.text }
          : { text: line.raw.text, confidence }) satisfies RawLine,
      })),
  )

/** 1-6 lines in ascending true line number. */
const page: fc.Arbitrary<RawLine[]> = fc
  .array(pageLine, { minLength: 1, maxLength: 6 })
  .map(lines =>
    [...lines].sort((a, b) => a.lineNo - b.lineNo).map(line => line.raw),
  )

const options: fc.Arbitrary<RepairOptions> = fc.record(
  {
    maxEdits: fc.integer({ min: 0, max: 3 }),
    maxCandidates: fc.integer({ min: 1, max: 5000 }),
    confidenceThreshold: fc.integer({ min: 0, max: 10 }).map(n => n / 10),
  },
  { requiredKeys: [] },
)

const KEYS = Object.keys(dialect.confusionSets)

/** Fully shuffles `items` (a permutation, not a proper subset). */
function permutation<T>(items: readonly T[]): fc.Arbitrary<T[]> {
  return fc.shuffledSubarray([...items], {
    minLength: items.length,
    maxLength: items.length,
  })
}

/** The shipped Confusion_Sets mapping in a shuffled key and member order. */
const shuffledSets: fc.Arbitrary<Record<string, string[]>> = fc
  .tuple(
    permutation(KEYS),
    fc.tuple(...KEYS.map(key => permutation(dialect.confusionSets[key] ?? []))),
  )
  .map(([order, members]) => {
    const sets: Record<string, string[]> = {}
    for (const key of order) sets[key] = members[KEYS.indexOf(key)] ?? []
    return sets
  })

/** Each key's members, sorted, so mappings compare regardless of order. */
function normalised(sets: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(sets).map(([key, members]) => [key, [...members].sort()]),
  )
}

describe('Property 5: Determinism and order independence', () => {
  it(
    'repairPage is deep-equal when repeated and under a reordered confusion map',
    () => {
      fc.assert(
        fc.property(page, options, shuffledSets, (lines, opts, sets) => {
          const shuffled: DialectPlugin = { ...dialect, confusionSets: sets }
          // The reordered plugin is a different object with the same mapping.
          expect(shuffled.confusionSets).not.toBe(dialect.confusionSets)
          expect(normalised(sets)).toStrictEqual(
            normalised(dialect.confusionSets),
          )

          const first = repairPage(lines, dialect, opts)
          const second = repairPage(lines, dialect, opts)
          expect(second).toStrictEqual(first)

          const reordered = repairPage(lines, shuffled, opts)
          expect(reordered).toStrictEqual(first)
        }),
        { numRuns: NUM_RUNS },
      )
    },
    TIMEOUT_MS,
  )
})
