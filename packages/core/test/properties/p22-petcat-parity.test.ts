// Feature: basic-core, Property 22: Petcat parity (differential). When petcat
// is available, for batches of 1–100 lines with unique strictly-ascending line
// numbers in 0–63999 and 1–80 MVP_Charset characters each, `crunch` of each
// line equals the body bytes `petcat -w2` produces for it (read back with
// `parsePrg`), and line count and line numbers match. When petcat's
// Load_Address is $0801, its Link_Pointers also equal those of the image
// `assemblePrg` builds from the Tokenizer output.
//
// **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7**
// - 12.1: ≤25 runs, batches of 1–100 lines, one petcat run per batch.
// - 12.2: fail on line count, line number or body mismatch, reporting the
//   first mismatching line's number, text, Tokenizer hex and petcat hex.
// - 12.3: `describe.skipIf` with a "petcat not found" title when absent.
// - 12.4: petcat gets the `toPetcatCase` copy; the Tokenizer gets the original.
// - 12.5: `runPetcat` throws (failing the test) on non-zero exit, timeout or
//   missing PRG, with status/timeout and stderr in the message.
// - 12.6: Link_Pointer comparison when the Load_Address is $0801.
// - 12.7: the excluded input patterns live only in `PETCAT_EXCLUSIONS` below.
//
// PARITY GAP: generated lines are passed through every entry of
// `PETCAT_EXCLUSIONS` before both petcat and the Tokenizer see them, so these
// three patterns are NOT compared against petcat:
// - two petcat divergences, confirmed against the C64 ROM, where petcat
//   differs from the ROM and the Tokenizer matches the ROM:
//   `print-question-mark` (Req 3.8) and `quoted-colon-in-data` (Req 3.3);
// - one line-framing rule, `leading-spaces` (Req 3.6, 9.1): petcat and the
//   ROM agree and both discard spaces between the line number and the text,
//   and the Tokenizer is given the text after that framing.
// The ROM evidence is recorded in docs/decisions.md and automated by the
// optional test packages/core/test/x64sc.rom-divergences.test.ts (Req 12.8).
// The Tokenizer's behaviour for these patterns is covered by Property 2 and
// the tokenizer unit tests instead. No exclusion logic exists outside that
// list, and every failure message names the exclusions that were applied.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { LOAD_ADDRESS, assemblePrg, parsePrg } from '../../src/prg'
import { CrunchState, crunch, crunchWithMap } from '../../src/tokenize'
import { MAX_LINE_LENGTH, keywordText, mvpChar } from '../arbitraries'
import {
  PETCAT_TIMEOUT_MS,
  findPetcat,
  runPetcat,
  toPetcatCase,
} from '../helpers/petcat'

const petcatPath = findPetcat()

const TOKEN_PRINT = 0x99
const COLON = 0x3a

interface BatchLine {
  lineNo: number
  text: string
}

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ')

function charExcept(excluded: string): fc.Arbitrary<string> {
  return mvpChar.filter(c => !excluded.includes(c))
}

/** Region payload biased toward keyword spellings and `?`. */
function payload(excluded: string, maxLength: number): fc.Arbitrary<string> {
  return fc
    .array(
      fc.oneof(
        { arbitrary: keywordText, weight: 1 },
        { arbitrary: charExcept(excluded), weight: 3 },
        { arbitrary: fc.constant('?'), weight: 1 },
      ),
      { maxLength },
    )
    .map(parts => parts.join(''))
}

const segment: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: keywordText, weight: 4 },
  { arbitrary: mvpChar, weight: 6 },
  { arbitrary: fc.constantFrom('?', ' ', '"', ':'), weight: 2 },
  { arbitrary: payload('"', 8).map(p => `"${p}"`), weight: 2 },
  { arbitrary: payload(':', 8).map(p => `DATA${p}:`), weight: 1 },
)

const finalSegment: fc.Arbitrary<string | null> = fc.option(
  fc.oneof(
    payload('', 12).map(p => `REM${p}`),
    payload(':', 12).map(p => `DATA${p}`),
    payload('"', 12).map(p => `"${p}`),
  ),
  { freq: 3 },
)

/**
 * One input pattern removed from generated lines: either a place where petcat
 * differs from the C64 ROM (`petcat-divergence`), or line framing on which
 * petcat and the ROM agree but which the Tokenizer never sees (`line-framing`).
 */
export interface PetcatExclusion {
  readonly id: string
  readonly kind: 'petcat-divergence' | 'line-framing'
  /** One line, citing the requirement clauses the Tokenizer follows. */
  readonly reason: string
  /** Rewrites `text` so the pattern no longer occurs; idempotent. */
  readonly apply: (text: string) => string
}

/**
 * Replaces, at each Tokenizer byte that `match` selects, the source character
 * with `replacement`. The Tokenizer's region map is used, so only characters
 * in the intended region are touched. Replacement characters (`!`, `;`)
 * occur in no keyword and delimit no region, like `?` in normal text and `:`
 * inside quotes, so every other byte and region of the line is unchanged.
 */
function replaceMapped(
  text: string,
  replacement: string,
  // `state` is a CrunchState value, stored as a byte in `CrunchTrace.states`.
  match: (byte: number, state: number, at: number) => boolean,
): string {
  const { bytes, offsets, states } = crunchWithMap(text)
  const chars = text.split('')
  for (let i = 0; i < bytes.length; i++) {
    const at = offsets[i]!
    if (match(bytes[i]!, states[i]!, at)) chars[at] = replacement
  }
  return chars.join('')
}

/**
 * The complete list of input patterns excluded from petcat parity (Req 12.7).
 * Generated lines go through every entry, in order, and through nothing else.
 */
export const PETCAT_EXCLUSIONS = [
  {
    id: 'leading-spaces',
    kind: 'line-framing',
    reason:
      'Line framing, not a divergence: petcat and the C64 ROM both discard spaces between the line number and the text, so the Tokenizer gets the framed text (Req 3.6, Req 9.1).',
    apply: text => text.trimStart(),
  },
  {
    id: 'print-question-mark',
    kind: 'petcat-divergence',
    reason:
      'petcat -w2 never crunches `?` to PRINT outside Quoted_Text/DATA_Tail/REM_Tail; the ROM and Tokenizer do (Req 3.8).',
    // A `?` crunched to PRINT becomes `!`, unless it follows an odd number of
    // `"`: then it is in Quoted_Text whatever the Tokenizer did, so it stays
    // and a wrong `$99` surfaces as a parity mismatch.
    apply: text =>
      replaceMapped(
        text,
        '!',
        (byte, _state, at) =>
          byte === TOKEN_PRINT &&
          text[at] === '?' &&
          (text.slice(0, at).split('"').length - 1) % 2 === 0,
      ),
  },
  {
    id: 'quoted-colon-in-data',
    kind: 'petcat-divergence',
    reason:
      'petcat ends a DATA_Tail at a colon inside quotes; the ROM and Tokenizer keep the DATA_Tail open (Req 3.3).',
    // The colon that ends a DATA_Tail is labelled Normal, so a colon labelled
    // DataTail is inside a quote within the tail; it becomes `;`.
    apply: text =>
      replaceMapped(
        text,
        ';',
        (byte, state) => byte === COLON && state === CrunchState.DataTail,
      ),
  },
] as const satisfies readonly PetcatExclusion[]

const EXCLUSION_NOTE =
  'parity gap: PETCAT_EXCLUSIONS applied to generated lines: ' +
  PETCAT_EXCLUSIONS.map(ex => `${ex.id} (${ex.kind})`).join(', ')

/** Applies every entry of `PETCAT_EXCLUSIONS`, in order. */
function withoutExcludedPatterns(line: string): string {
  let text = line
  for (const ex of PETCAT_EXCLUSIONS) text = ex.apply(text)
  return text
}

/** 1–80 MVP_Charset characters, minus the `PETCAT_EXCLUSIONS` patterns. */
const parityLine: fc.Arbitrary<string> = fc
  .tuple(fc.array(segment, { minLength: 1, maxLength: 30 }), finalSegment)
  .map(([segments, last]) =>
    (last === null ? segments : [...segments, last])
      .join('')
      .slice(0, MAX_LINE_LENGTH),
  )
  .map(withoutExcludedPatterns)
  .filter(line => line.length >= 1)

const batchArb: fc.Arbitrary<BatchLine[]> = fc
  .uniqueArray(
    fc.record({
      lineNo: fc.integer({ min: 0, max: 63999 }),
      text: parityLine,
    }),
    { minLength: 1, maxLength: 100, selector: l => l.lineNo },
  )
  .map(lines => [...lines].sort((a, b) => a.lineNo - b.lineNo))

/**
 * Link_Pointers of a PRG image in record order, ending with the `$0000`
 * terminator link. Records are walked by their `$00` terminators, not by the
 * stored links, so a wrong link does not derail the walk.
 */
function linkPointers(image: Uint8Array): number[] {
  const links: number[] = []
  let offset = 2
  while (offset + 1 < image.length) {
    const link = image[offset]! | (image[offset + 1]! << 8)
    links.push(link)
    if (link === 0) break
    let end = offset + 4
    while (end < image.length && image[end] !== 0) end++
    offset = end + 1
  }
  return links
}

function describeLine(
  index: number,
  line: BatchLine | undefined,
  ours: Uint8Array | undefined,
  theirs: { lineNo: number; body: Uint8Array } | undefined,
): string {
  return [
    `first mismatch at position ${index}:`,
    `  line number: ours ${line?.lineNo ?? '(none)'}, petcat ${theirs?.lineNo ?? '(none)'}`,
    `  source text: ${line === undefined ? '(none)' : JSON.stringify(line.text)}`,
    `  Tokenizer:   ${ours === undefined ? '(none)' : hex(ours)}`,
    `  petcat:      ${theirs === undefined ? '(none)' : hex(theirs.body)}`,
    `  (${EXCLUSION_NOTE})`,
  ].join('\n')
}

// Runs with or without petcat, so the declared parity gap is always checked.
describe('Property 22: PETCAT_EXCLUSIONS (Req 12.7)', () => {
  const samples: Record<string, { input: string; expected: string }> = {
    'leading-spaces': { input: '   PRINT A', expected: 'PRINT A' },
    'print-question-mark': {
      input: '?"?":A?B:REM ?',
      expected: '!"?":A!B:REM ?',
    },
    'quoted-colon-in-data': {
      input: 'DATA":"END:PRINT":"',
      expected: 'DATA";"END:PRINT":"',
    },
  }

  it('lists two petcat divergences and one line-framing rule, each with a one-line reason citing its Req clauses', () => {
    expect(PETCAT_EXCLUSIONS.map(ex => [ex.id, ex.kind])).toEqual([
      ['leading-spaces', 'line-framing'],
      ['print-question-mark', 'petcat-divergence'],
      ['quoted-colon-in-data', 'petcat-divergence'],
    ])
    const clauses: Record<string, string[]> = {
      'leading-spaces': ['Req 3.6', 'Req 9.1'],
      'print-question-mark': ['Req 3.8'],
      'quoted-colon-in-data': ['Req 3.3'],
    }
    for (const ex of PETCAT_EXCLUSIONS) {
      expect(ex.reason.trim().length).toBeGreaterThan(0)
      expect(ex.reason).not.toMatch(/\n/)
      for (const clause of clauses[ex.id]!) {
        expect(ex.reason, ex.id).toContain(clause)
      }
    }
    // The framing rule is where petcat and the ROM agree, not a divergence.
    const framing = PETCAT_EXCLUSIONS[0]
    expect(framing.reason).toMatch(/petcat and the C64 ROM both discard/)
  })

  it('each transform removes its pattern from a representative input and is idempotent', () => {
    for (const ex of PETCAT_EXCLUSIONS) {
      const { input, expected } = samples[ex.id]!
      const once = ex.apply(input)
      expect(once, ex.id).toBe(expected)
      expect(ex.apply(once), ex.id).toBe(once)
    }
  })

  it('the transforms keep the regions of the rest of the line', () => {
    // `END` after the replaced colon is still in the DATA_Tail, so it stays
    // as letters; `PRINT` after the `!` is still crunched.
    expect(hex(crunch(withoutExcludedPatterns(' DATA":"END')))).toBe(
      '83 22 3b 22 45 4e 44',
    )
    expect(hex(crunch(withoutExcludedPatterns('A?PRINT')))).toBe('41 21 99')
  })
})

const title =
  petcatPath === null
    ? 'Property 22: petcat parity (skipped: petcat not found on PATH)'
    : 'Property 22: petcat parity'

describe.skipIf(petcatPath === null)(title, () => {
  it(
    'crunch matches petcat -w2 line for line, and link pointers match at $0801',
    () => {
      fc.assert(
        fc.property(batchArb, batch => {
          const listing = batch
            .map(l => `${l.lineNo} ${toPetcatCase(l.text)}`)
            .join('\n')
          const petcatPrg = runPetcat(listing, petcatPath)
          const parsed = parsePrg(petcatPrg)
          const ours = batch.map(l => crunch(l.text))

          const count = Math.max(batch.length, parsed.lines.length)
          for (let i = 0; i < count; i++) {
            const line = batch[i]
            const theirs = parsed.lines[i]
            const mine = ours[i]
            if (
              line === undefined ||
              theirs === undefined ||
              mine === undefined ||
              theirs.lineNo !== line.lineNo ||
              hex(theirs.body) !== hex(mine)
            ) {
              throw new Error(
                `line count: ours ${batch.length}, petcat ${parsed.lines.length}\n` +
                  describeLine(i, line, mine, theirs),
              )
            }
          }

          if (parsed.loadAddress === LOAD_ADDRESS) {
            const theirLinks = linkPointers(petcatPrg)
            const ourLinks = linkPointers(
              assemblePrg(
                batch.map((l, i) => ({ lineNo: l.lineNo, body: ours[i]! })),
              ),
            )
            const at = ourLinks.findIndex((v, i) => v !== theirLinks[i])
            if (at !== -1 || ourLinks.length !== theirLinks.length) {
              const i = at === -1 ? ourLinks.length : at
              throw new Error(
                `link pointer ${i} differs: ours $${ourLinks[i]?.toString(16) ?? '(none)'}, ` +
                  `petcat $${theirLinks[i]?.toString(16) ?? '(none)'}\n` +
                  `  (${EXCLUSION_NOTE})`,
              )
            }
          }
        }),
        { numRuns: 25 },
      )
    },
    // 25 petcat runs, each bounded by PETCAT_TIMEOUT_MS (Req 12.5).
    Math.max(60_000, PETCAT_TIMEOUT_MS * 3),
  )
})
