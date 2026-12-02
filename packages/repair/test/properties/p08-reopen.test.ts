// Feature: repair-loop, Property 8: Reopen correctness.
// For all pages with chosen candidates and Boot_Failures, after
// `reopenFromBootFailure` every targeted line has lost its chosen candidate,
// its previous chosen candidate is demoted and is not chosen again, and its
// status is not `VERIFIED`; and every non-targeted line that was a
// Pinned_Line or excluded keeps its resolution and chosen candidate.
//
// **Validates: Requirements 11.3, 11.4, 11.6, 14.8**
// - 11.3: the lines named by the failure are the non-excluded lines whose
//   chosen line number equals `failure.lineNo`.
// - 11.4: a named DATA_Line also targets the nearest non-excluded line
//   before and after it when that line is a DATA_Line.
// - 11.6: each target's chosen candidate is demoted, its choice cleared, its
//   Resolution `none`, its reopened flag set, and the page recomputed.
// - 14.8: the property itself.
//
// Pages are built from generated text only (DATA lines and the statement
// templates of `programText`), read back with up to two confusion-map
// substitutions, repaired with `repairPage`, then given person actions
// (choose, edit, exclude) and sometimes an earlier reopen. The failure names
// a chosen line number most of the time, otherwise a random one, and its
// message is sometimes `OUT OF DATA` (Req 11.5 adds every edited DATA_Line).
//
// The expected target set is computed here from the rules above over the
// list of non-excluded indices, without calling `boot.ts`. A DATA_Line is
// defined by the dialect's tokenizer (its chosen text tokenizes to bytes
// containing the `DATA` token 0x83), so the oracle uses `dialect.tokenize`.
//
// What may change on a line that is not targeted: every candidate's
// `orderOk` (the Page_Pass is recomputed, and a target's option set changes)
// and the Confidence_Note that counts live candidates. On a Pinned_Line
// (Resolution `chosen` or `edited`) nothing else may change: it stays
// `VERIFIED` with the same Resolution and the same chosen candidate. On an
// excluded line nothing else may change: it stays excluded with no choice.
// On any other line the status, chosen candidate, Resolution (between `auto`
// and `none`) and unresolved reason may also change, because the Page_Pass
// may give it more or fewer live candidates; its source, reading, stats,
// reopened flag and candidates (apart from `orderOk`) may not.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { lintOk } from '@revenant/core'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { reopenFromBootFailure, type BootFailure } from '../../src/boot.ts'
import {
  repairPage,
  type LineRepair,
  type PageRepair,
  type RepairCandidate,
} from '../../src/repair.ts'
import { chooseCandidate, editLine, excludeLine } from '../../src/select.ts'
import { formatRawLine, type RawLine } from '../../src/split.ts'
import { programText, type TruthLine } from '../arbitraries.ts'

const NUM_RUNS = 200
// Each run repairs and reopens a page of up to 7 lines. Alone this takes about
// 2 s, but under the parallel root `pnpm test` it passed Vitest's default 5 s.
const TIMEOUT_MS = 60_000

/** BASIC V2 `DATA` token byte. */
const DATA_TOKEN = 0x83

/** A small search keeps each page fast; two edits cover the noise below. */
const OPTIONS = { maxEdits: 2 }

const MESSAGES = ['SYNTAX', 'OUT OF DATA', 'ILLEGAL QUANTITY'] as const

/** `DATA` followed by one to five small numbers. */
const dataText: fc.Arbitrary<string> = fc
  .array(fc.integer({ min: 0, max: 999 }), { minLength: 1, maxLength: 5 })
  .map(ns => `DATA ${ns.join(',')}`)
  .filter(lintOk)

type Action =
  | { kind: 'keep' }
  | { kind: 'choose'; pick: number }
  | { kind: 'edit' }
  | { kind: 'exclude' }

const action: fc.Arbitrary<Action> = fc.oneof(
  { arbitrary: fc.constant({ kind: 'keep' as const }), weight: 4 },
  {
    arbitrary: fc.nat().map(pick => ({ kind: 'choose' as const, pick })),
    weight: 2,
  },
  { arbitrary: fc.constant({ kind: 'edit' as const }), weight: 1 },
  { arbitrary: fc.constant({ kind: 'exclude' as const }), weight: 1 },
)

/** One generated line: gap from the previous line number, text, noise, action. */
interface LineSpec {
  readonly gap: number
  readonly text: string
  /** (position, member) picks; each replaces one confusable character. */
  readonly noise: readonly (readonly [number, number])[]
  readonly action: Action
}

const lineSpec: fc.Arbitrary<LineSpec> = fc.record({
  // A gap of 0 repeats a line number, so several lines can be named at once.
  gap: fc.integer({ min: 0, max: 40 }),
  text: fc.oneof(dataText, programText),
  noise: fc.array(fc.tuple(fc.nat(), fc.nat()), { maxLength: 2 }),
  action,
})

/** A failure: most often at a chosen line number, otherwise at `lineNo`. */
interface FailureSpec {
  readonly message: (typeof MESSAGES)[number]
  readonly useChosen: boolean
  readonly pick: number
  readonly lineNo: number
}

const failureSpec: fc.Arbitrary<FailureSpec> = fc.record({
  message: fc.constantFrom(...MESSAGES),
  useChosen: fc.integer({ min: 0, max: 4 }).map(n => n > 0),
  pick: fc.nat(),
  lineNo: fc.integer({ min: 0, max: 63999 }),
})

/** Single-code-unit confusion-map members for `ch`. */
function membersOf(ch: string): readonly string[] {
  if (!Object.hasOwn(dialect.confusionSets, ch)) return []
  return (dialect.confusionSets[ch] ?? []).filter(m => m.length === 1)
}

/** The Typesetter row of `truth`, misread at the noise positions. */
function misread(truth: TruthLine, noise: LineSpec['noise']): RawLine {
  const chars = formatRawLine(truth).split('')
  const eligible = chars
    .map((ch, i) => ({ i, members: membersOf(ch) }))
    .filter(p => p.members.length > 0)
  for (const [at, member] of noise) {
    const p = eligible[at % Math.max(1, eligible.length)]
    if (p !== undefined) chars[p.i] = p.members[member % p.members.length] ?? ''
  }
  return { text: chars.join('') }
}

/** Repairs the generated lines, then applies each line's action in order. */
function buildPage(specs: readonly LineSpec[]): PageRepair {
  let lineNo = 0
  const truths = specs.map(spec => {
    lineNo += spec.gap
    return {
      lineNo,
      text: spec.text,
      code: dialect.checksum(lineNo, spec.text),
    }
  })
  let page = repairPage(
    truths.map((truth, i) => misread(truth, specs[i]?.noise ?? [])),
    dialect,
    OPTIONS,
  )
  specs.forEach((spec, i) => {
    const truth = truths[i]
    const line = page.lines[i]
    if (truth === undefined || line === undefined) return
    const { action } = spec
    if (action.kind === 'choose' && line.candidates.length > 0) {
      page = chooseCandidate(page, i, action.pick % line.candidates.length)
    } else if (action.kind === 'edit') {
      page = editLine(page, i, truth, dialect).page
    } else if (action.kind === 'exclude') {
      page = excludeLine(page, i)
    }
  })
  return page
}

/** The failure a spec stands for on `page`. */
function failureOf(page: PageRepair, spec: FailureSpec): BootFailure {
  const chosen = page.lines.flatMap(l =>
    l.chosen === undefined ? [] : [l.chosen.lineNo],
  )
  const named = spec.useChosen
    ? chosen[spec.pick % Math.max(1, chosen.length)]
    : undefined
  return { message: spec.message, lineNo: named ?? spec.lineNo }
}

/** DATA_Line: the chosen text tokenizes to bytes containing `DATA`. */
function isDataLine(line: LineRepair | undefined): boolean {
  if (line?.chosen === undefined) return false
  try {
    return dialect.tokenize(line.chosen.text).includes(DATA_TOKEN)
  } catch {
    return false
  }
}

/** The expected sorted targets and the lines the failure names directly. */
function expectedTargets(
  page: PageRepair,
  failure: BootFailure,
): { targets: number[]; named: number[] } {
  const { lines } = page
  const included = lines
    .map((line, i) => ({ line, i }))
    .filter(({ line }) => line.resolution !== 'excluded')
  const named = included
    .filter(({ line }) => line.chosen?.lineNo === failure.lineNo)
    .map(({ i }) => i)
  if (named.length === 0) return { targets: [], named }
  const targets = new Set(named)
  for (const i of named) {
    if (!isDataLine(lines[i])) continue
    // Neighbours are taken among the non-excluded lines only.
    const k = included.findIndex(entry => entry.i === i)
    for (const neighbour of [included[k - 1], included[k + 1]]) {
      if (neighbour !== undefined && isDataLine(neighbour.line)) {
        targets.add(neighbour.i)
      }
    }
  }
  if (failure.message === 'OUT OF DATA') {
    for (const { line, i } of included) {
      if (isDataLine(line) && (line.chosen?.edits ?? 0) > 0) targets.add(i)
    }
  }
  return { targets: [...targets].sort((a, b) => a - b), named }
}

/** A candidate without the `orderOk` flag the Page_Pass recomputes. */
function withoutOrder(c: RepairCandidate): Omit<RepairCandidate, 'orderOk'> {
  const { orderOk: _orderOk, ...rest } = c
  return rest
}

/** The parts of a line that no reopen changes on a line it does not target. */
function stablePart(line: LineRepair): unknown {
  return {
    source: line.source,
    reading: line.reading,
    failure: line.failure,
    reopened: line.reopened,
    stats: line.stats,
    candidates: line.candidates.map(withoutOrder),
  }
}

const isLive = (c: RepairCandidate): boolean => !c.demoted && c.orderOk
const isPinned = (line: LineRepair): boolean =>
  line.resolution === 'chosen' || line.resolution === 'edited'

/** Checks one targeted line against its state before the reopen. */
function checkTarget(before: LineRepair, after: LineRepair): void {
  const { chosen } = before
  expect(chosen).toBeDefined()
  if (chosen === undefined) return
  const k = before.candidates.indexOf(chosen)
  expect(k).toBeGreaterThanOrEqual(0)

  expect(after.chosen).toBeUndefined()
  expect(after.resolution).toBe('none')
  expect(after.reopened).toBe(true)
  expect(after.status).not.toBe('VERIFIED')
  // Req 9.5: AMBIGUOUS with a Live_Candidate, UNRESOLVED otherwise.
  const live = after.candidates.some(isLive)
  expect(after.status).toBe(live ? 'AMBIGUOUS' : 'UNRESOLVED')
  if (after.status === 'UNRESOLVED') {
    expect(after.unresolvedReason).toBe('reopened')
  }

  const previous = after.candidates[k]
  expect(previous?.demoted).toBe(true)
  expect(previous !== undefined && isLive(previous)).toBe(false)
  // Only the previous choice gains `demoted`; nothing else but `orderOk` moves.
  expect(after.candidates.map(withoutOrder)).toEqual(
    before.candidates.map((c, j) =>
      withoutOrder(j === k ? { ...c, demoted: true } : c),
    ),
  )
  expect(after.source).toEqual(before.source)
  expect(after.reading).toEqual(before.reading)
  expect(after.stats).toEqual(before.stats)
}

/** Checks one line the reopen did not target. */
function checkOther(before: LineRepair, after: LineRepair): void {
  expect(stablePart(after)).toEqual(stablePart(before))
  if (isPinned(before)) {
    expect(after.resolution).toBe(before.resolution)
    expect(after.status).toBe('VERIFIED')
    const was = before.chosen
    const now = after.chosen
    expect(now).toBeDefined()
    if (was === undefined || now === undefined) return
    expect(after.candidates.indexOf(now)).toBe(before.candidates.indexOf(was))
    expect(withoutOrder(now)).toEqual(withoutOrder(was))
  } else if (before.resolution === 'excluded') {
    expect(after.resolution).toBe('excluded')
    expect(after.chosen).toBeUndefined()
  } else {
    expect(['auto', 'none']).toContain(after.resolution)
    if (after.chosen !== undefined) {
      expect(after.candidates).toContain(after.chosen)
      expect(isLive(after.chosen)).toBe(true)
    }
  }
}

/** Branches the generated cases reach, logged and checked to be non-zero. */
const seen = {
  runs: 0,
  noMatch: 0,
  match: 0,
  neighbourAdded: 0,
  outOfDataAdded: 0,
  pinnedTarget: 0,
  pinnedOther: 0,
  excludedOther: 0,
}

describe('Property 8: Reopen correctness', () => {
  it(
    'reopens exactly the expected targets and leaves the rest as stated',
    () => {
      fc.assert(
        fc.property(
          fc.array(lineSpec, { minLength: 1, maxLength: 7 }),
          fc.option(failureSpec, { nil: undefined }),
          failureSpec,
          (specs, priorSpec, spec) => {
            let page = buildPage(specs)
            // Sometimes an earlier reopen leaves reopened lines on the page.
            if (priorSpec !== undefined) {
              page = reopenFromBootFailure(
                page,
                failureOf(page, priorSpec),
                dialect,
              ).page
            }
            const failure = failureOf(page, spec)
            const snapshot = structuredClone(page)
            const expected = expectedTargets(page, failure)

            const result = reopenFromBootFailure(page, failure, dialect)

            expect(page).toStrictEqual(snapshot)
            expect(result.reopened).toEqual(expected.targets)
            seen.runs++

            if (expected.targets.length === 0) {
              seen.noMatch++
              expect(result.page).toStrictEqual(snapshot)
              return
            }
            seen.match++
            if (expected.targets.some(i => !expected.named.includes(i))) {
              if (failure.message === 'OUT OF DATA') seen.outOfDataAdded++
              else seen.neighbourAdded++
            }

            expect(result.page.dialect).toBe(page.dialect)
            expect(result.page.options).toEqual(page.options)
            expect(result.page.lines).toHaveLength(page.lines.length)
            const targets = new Set(expected.targets)
            page.lines.forEach((before, i) => {
              const after = result.page.lines[i]
              expect(after).toBeDefined()
              if (after === undefined) return
              if (targets.has(i)) {
                if (isPinned(before)) seen.pinnedTarget++
                checkTarget(before, after)
              } else {
                if (isPinned(before)) seen.pinnedOther++
                if (before.resolution === 'excluded') seen.excludedOther++
                checkOther(before, after)
              }
            })
          },
        ),
        { numRuns: NUM_RUNS },
      )
      console.log('Property 8 coverage:', seen)
      // Guard against a vacuous run: each branch is reached (about 15–135
      // times per 200 runs when this was written).
      for (const [branch, count] of Object.entries(seen)) {
        expect(count, branch).toBeGreaterThan(0)
      }
    },
    TIMEOUT_MS,
  )

  it('returns a deep-equal page and no targets for an unmatched line number', () => {
    fc.assert(
      fc.property(
        fc.array(lineSpec, { minLength: 1, maxLength: 7 }),
        fc.constantFrom(...MESSAGES),
        (specs, message) => {
          const page = buildPage(specs)
          // One past the largest line number on the page matches no chosen line.
          const used = page.lines.flatMap(l =>
            l.chosen === undefined ? [] : [l.chosen.lineNo],
          )
          const failure = { message, lineNo: Math.max(-1, ...used) + 1 }
          const snapshot = structuredClone(page)
          const result = reopenFromBootFailure(page, failure, dialect)
          expect(result.reopened).toEqual([])
          expect(result.page).toStrictEqual(snapshot)
          expect(page).toStrictEqual(snapshot)
        },
      ),
      { numRuns: 100 },
    )
  })
})
