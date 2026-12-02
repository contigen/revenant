// Feature: repair-loop, Property 7: Page ordering filter.
// For all small pages of per-line option sets, each candidate's `orderOk`
// equals a brute-force search over strictly-increasing choices of one option
// per non-empty set, and the page ordering is `conflict` exactly when no such
// choice exists.
//
// **Validates: Requirements 9.2, 9.3, 14.7**
// - 9.2: an option is `orderOk` exactly when some choice of one option from
//   every other non-empty set, together with it, strictly increases in page
//   order.
// - 9.3: when no choice from the non-empty sets strictly increases, the
//   ordering is `conflict` at the first line where the sequence cannot
//   continue, and every option is `orderOk`.
// - 14.7: the property itself.
//
// The reference enumerates every choice of one option per non-empty set
// (at most 3^6 = 729 choices) and never runs a greedy scan. The first
// blocking index is computed by brute force too: the smallest index `i` such
// that the non-empty sets at indices 0..i admit no strictly increasing
// choice. Empty sets (lines with no option, or excluded lines) take no part:
// they never block and their `orderOk` row is empty.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { pagePass } from '../../src/repair.ts'
import { OPTION_MAX, optionSets } from '../arbitraries.ts'

type Sets = readonly (readonly number[])[]

/** A chosen option: the line index and the option index within its set. */
interface Pick {
  readonly line: number
  readonly option: number
}

/**
 * Every strictly increasing choice of one option per non-empty set among
 * the first `upTo` lines, as lists of picks.
 */
function increasingChoices(sets: Sets, upTo: number = sets.length): Pick[][] {
  const out: Pick[][] = []
  const walk = (i: number, last: number, acc: Pick[]): void => {
    if (i === upTo) {
      out.push(acc)
      return
    }
    const set = sets[i] ?? []
    if (set.length === 0) {
      walk(i + 1, last, acc)
      return
    }
    set.forEach((v, j) => {
      if (v > last) walk(i + 1, v, [...acc, { line: i, option: j }])
    })
  }
  walk(0, -Infinity, [])
  return out
}

/** The brute-force expectation for one page of option sets. */
function reference(sets: Sets): {
  ordering: { kind: 'ok' } | { kind: 'conflict'; firstBlockingIndex: number }
  orderOk: boolean[][]
} {
  const full = increasingChoices(sets)
  if (full.length === 0) {
    let blocking = 0
    while (increasingChoices(sets, blocking + 1).length > 0) blocking++
    return {
      ordering: { kind: 'conflict', firstBlockingIndex: blocking },
      orderOk: sets.map(set => set.map(() => true)),
    }
  }
  const orderOk = sets.map(set => set.map(() => false))
  for (const choice of full) {
    for (const { line, option } of choice) {
      const row = orderOk[line]
      if (row !== undefined) row[option] = true
    }
  }
  return { ordering: { kind: 'ok' }, orderOk }
}

/**
 * Pages biased toward a strictly increasing choice existing: line `i` draws
 * from a window that moves up with `i`, so the `ok` branch with a mix of
 * feasible and infeasible options is well covered alongside `optionSets`.
 */
const risingSets: fc.Arbitrary<number[][]> = fc
  .array(
    fc.uniqueArray(fc.integer({ min: 0, max: 5 }), { maxLength: 3 }),
    { maxLength: 6 },
  )
  .map(page =>
    page.map((set, i) => set.map(d => Math.min(OPTION_MAX, 2 * i + d))),
  )

const pages = fc.oneof(optionSets, risingSets)

describe('Property 7: Page ordering filter', () => {
  it('matches a brute-force search over strictly increasing choices', () => {
    fc.assert(
      fc.property(pages, sets => {
        const actual = pagePass(sets)
        const expected = reference(sets)
        expect(actual.ordering).toEqual(expected.ordering)
        expect(actual.orderOk).toEqual(expected.orderOk)
      }),
      { numRuns: 500 },
    )
  })

  it('reports conflict at the first blocking line, skipping empty sets', () => {
    // 5 then 3 cannot increase; the empty set at index 1 takes no part.
    expect(pagePass([[5], [], [3, 4], [9]])).toEqual({
      ordering: { kind: 'conflict', firstBlockingIndex: 2 },
      orderOk: [[true], [], [true, true], [true]],
    })
  })

  it('marks only the options that fit some increasing choice', () => {
    expect(pagePass([[1, 7], [], [2, 8], [3]])).toEqual({
      ordering: { kind: 'ok' },
      orderOk: [[true, false], [], [true, false], [true]],
    })
  })

  it('treats a page of empty sets as ok', () => {
    expect(pagePass([])).toEqual({ ordering: { kind: 'ok' }, orderOk: [] })
    expect(pagePass([[], []])).toEqual({
      ordering: { kind: 'ok' },
      orderOk: [[], []],
    })
  })
})
