// Feature: basic-core, Property 22: Petcat parity (differential). When petcat
// is available, for batches of 1–100 lines with unique strictly-ascending line
// numbers in 0–63999 and 1–80 MVP_Charset characters each, `crunch` of each
// line equals the body bytes `petcat -w2` produces for it (read back with
// `parsePrg`), and line count and line numbers match. When petcat's
// Load_Address is $0801, its Link_Pointers also equal those of the image
// `assemblePrg` builds from the Tokenizer output.
//
// **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6**
// - 12.1: ≤25 runs, batches of 1–100 lines, one petcat run per batch.
// - 12.2: fail on line count, line number or body mismatch, reporting the
//   first mismatching line's number, text, Tokenizer hex and petcat hex.
// - 12.3: `describe.skipIf` with a "petcat not found" title when absent.
// - 12.4: petcat gets the `toPetcatCase` copy; the Tokenizer gets the original.
// - 12.5: `runPetcat` throws (failing the test) on non-zero exit, timeout or
//   missing PRG, with status/timeout and stderr in the message.
// - 12.6: Link_Pointer comparison when the Load_Address is $0801.
//
// Input patterns excluded because petcat's input format or tokenizer differs
// from the C64 ROM (evidence in docs/decisions.md, "petcat parity findings"):
// - leading spaces in the text: petcat drops every space after the line
//   number, so they are removed from generated lines;
// - `?` that the ROM crunches to PRINT (outside Quoted_Text, DATA_Tail and
//   REM_Tail): petcat -w2 always writes `$3F`, so such a `?` is replaced by
//   `!`. Neither character occurs in any keyword or delimits a region, so the
//   swap leaves every other byte and region of the line unchanged;
// - `:` inside a quoted part of a DATA_Tail: petcat ends the DATA_Tail at
//   it, the ROM does not (its quote loop copies the colon without the DATA
//   check), so such a colon is replaced by `;`.
import fc from 'fast-check'
import { describe, it } from 'vitest'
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
 * Removes the two excluded petcat patterns, using the Tokenizer's region map:
 *
 * - each `?` crunched to PRINT becomes `!`, unless it follows an odd number
 *   of `"` (then it is in Quoted_Text whatever the Tokenizer did, so it stays
 *   and a wrong `$99` surfaces as a mismatch);
 * - each `:` inside a quoted part of a DATA_Tail becomes `;`.
 *
 * `!` and `;` occur in no keyword and delimit no region, like `?` in normal
 * text and `:` inside quotes, so every other byte and region is unchanged.
 */
function withoutExcludedPatterns(line: string): string {
  const { bytes, offsets, states } = crunchWithMap(line)
  const chars = line.split('')
  for (let i = 0; i < bytes.length; i++) {
    const at = offsets[i]!
    if (bytes[i] === TOKEN_PRINT && chars[at] === '?') {
      const quotesBefore = line.slice(0, at).split('"').length - 1
      if (quotesBefore % 2 === 0) chars[at] = '!'
    } else if (bytes[i] === COLON && states[i] === CrunchState.DataTail) {
      // The colon that ends a DATA_Tail is labelled Normal, so this one is
      // inside a quote within the tail.
      chars[at] = ';'
    }
  }
  return chars.join('')
}

/** 1–80 MVP_Charset characters, minus the excluded petcat patterns. */
const parityLine: fc.Arbitrary<string> = fc
  .tuple(fc.array(segment, { minLength: 1, maxLength: 30 }), finalSegment)
  .map(([segments, last]) =>
    (last === null ? segments : [...segments, last])
      .join('')
      .slice(0, MAX_LINE_LENGTH)
      .trimStart(),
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
  ].join('\n')
}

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
                  `petcat $${theirLinks[i]?.toString(16) ?? '(none)'}`,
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
