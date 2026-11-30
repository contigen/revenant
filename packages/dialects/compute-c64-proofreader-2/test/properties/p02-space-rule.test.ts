// Feature: checksum-engine, Property 2: Space rule. (a) Inserting or removing
// any number of spaces outside quotation marks never changes
// `checksum(lineNo, text)`. (b) A space inside quotation marks is a counted
// character of value $20: inserting n >= 1 spaces at a point inside a quoted
// segment that is followed by a later non-space character adds exactly
// 32*(n*p + n*(n-1)/2) + n*S (mod 65536) to the 16-bit pre-fold total, where
// p is the 1-based position the first inserted space takes and S is the sum
// of the values of every counted character after the insertion point; the
// code is the fold of that total, so it is a function of the exact space
// count. (b') Spaces at the end of a final unclosed quotation are trailing
// spaces, dropped by the screen editor, and never change the code.
//
// **Validates: Requirements 3.4, 3.5, 9.3**
// - 3.4 / 9.3 (outside quotes): sub-property (a), a pure black-box equality.
// - 3.5 / 9.3 (inside quotes): sub-properties (b) and (b').
//
// What (b) deliberately does NOT assert: that inserting a space inside quotes
// always changes the two-letter code. The total always moves by the delta
// above, but the XOR fold maps 65536 totals onto 256 codes, so two different
// totals can share a code (`docs/algorithm.md`, "Consequences worth
// knowing": "the code usually changes"). Instead (b) asserts the exact code
// the resolved algorithm gives after the insertion: the fold of
// (base total + delta), where the base total comes from a reference model
// that reads quote state from the generator's segment structure rather than
// by scanning for `"`. The same run also checks the model against
// `checksum` on the base line, so the model is anchored to the
// implementation (which agrees with the oracle on 1012 of 1012 recorded
// lines, `docs/decisions.md`, "2026-11-29: Proofreader algorithm study").
//
// Lines are built from segments with known quote structure: outside segments
// (no spaces, no quotation marks; spaces are added between their characters
// as gaps), closed quoted segments (any MVP_Charset character except `"`,
// spaces included) and an optional final unclosed quoted segment. All text is
// generated; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { CODE_ALPHABET, checksum } from '../../checksum'

const NUM_RUNS = 300

const SPACE = 0x20
const QUOTE = 0x22

/** MVP_Charset ($20-$5F) characters, filtered by `keep`. */
function charsWhere(keep: (code: number) => boolean): string[] {
  const out: string[] = []
  for (let c = 0x20; c <= 0x5f; c++) if (keep(c)) out.push(String.fromCharCode(c))
  return out
}

/** Characters allowed in an outside segment: no space, no quotation mark. */
const OUTSIDE_CHARS = charsWhere((c) => c !== SPACE && c !== QUOTE)
/** Characters allowed inside a quoted segment: anything but `"`. */
const QUOTED_CHARS = charsWhere((c) => c !== QUOTE)

type Segment =
  | { readonly kind: 'outside'; readonly chars: string }
  | { readonly kind: 'quoted'; readonly content: string }

const lineNoArb = fc.integer({ min: 0, max: 63999 })

const outsideArb = fc
  .string({ unit: fc.constantFrom(...OUTSIDE_CHARS), maxLength: 8 })
  .map((chars): Segment => ({ kind: 'outside', chars }))

// Spaces weighted up so quoted content often holds several.
const quotedUnit = fc.oneof(
  { arbitrary: fc.constant(' '), weight: 1 },
  { arbitrary: fc.constantFrom(...QUOTED_CHARS), weight: 3 },
)
const quotedContentArb = fc.string({ unit: quotedUnit, maxLength: 10 })
const quotedArb = quotedContentArb.map((content): Segment => ({ kind: 'quoted', content }))

const segmentsArb = fc.array(fc.oneof(outsideArb, quotedArb), { maxLength: 5 })

/** Renders segments; `gaps[i][j]` spaces go before character j of outside segment i. */
function render(segments: readonly Segment[], gaps?: readonly (readonly number[])[]): string {
  let out = ''
  segments.forEach((seg, i) => {
    if (seg.kind === 'quoted') {
      out += `"${seg.content}"`
      return
    }
    const g = gaps?.[i]
    for (let j = 0; j <= seg.chars.length; j++) {
      out += ' '.repeat(g?.[j] ?? 0)
      out += seg.chars.charAt(j)
    }
  })
  return out
}

/** Number of gap slots in outside segment `seg` (0 for a quoted one). */
function gapSlots(seg: Segment): number {
  return seg.kind === 'outside' ? seg.chars.length + 1 : 0
}

// ---------------------------------------------------------------------------
// Reference model for (b): counted values come from the segment structure.
// ---------------------------------------------------------------------------

function values(s: string): number[] {
  return Array.from(s, (ch) => ch.charCodeAt(0))
}

/** Counted character values of segments rendered without outside spaces. */
function countedOf(segments: readonly Segment[]): number[] {
  return segments.flatMap((seg) =>
    seg.kind === 'outside' ? values(seg.chars) : [QUOTE, ...values(seg.content), QUOTE],
  )
}

/** 16-bit total: seed with lineNo, add value * 1-based position. */
function totalOf(lineNo: number, counted: readonly number[]): number {
  let total = lineNo
  counted.forEach((v, i) => {
    total = (total + v * (i + 1)) % 65536
  })
  return total
}

/** Fold a 16-bit total to the two-letter code, low nibble first. */
function codeOf(total: number): string {
  const x = (total & 0xff) ^ (total >>> 8)
  return CODE_ALPHABET.charAt(x & 0x0f) + CODE_ALPHABET.charAt(x >>> 4)
}

// ---------------------------------------------------------------------------
// Generators for (b): a target quoted segment and an insertion offset in it.
// ---------------------------------------------------------------------------

interface InsideCase {
  readonly lineNo: number
  readonly before: readonly Segment[]
  readonly target: string
  /** `false`: the target is a final unclosed quotation. */
  readonly closed: boolean
  readonly after: readonly Segment[]
  readonly offset: number
  readonly n: number
}

/** Index of the last non-space character of `s`, or -1. */
function lastNonSpace(s: string): number {
  for (let i = s.length - 1; i >= 0; i--) if (s.charCodeAt(i) !== SPACE) return i
  return -1
}

const closedTargetArb = fc
  .record({ lineNo: lineNoArb, before: segmentsArb, target: quotedContentArb, after: segmentsArb })
  .chain((r) =>
    fc.record({
      offset: fc.integer({ min: 0, max: r.target.length }),
      n: fc.integer({ min: 1, max: 10 }),
    }).map((o): InsideCase => ({ ...r, closed: true, ...o })),
  )

// An unclosed target holds at least one non-space character, and the offset
// lies at or before the last one, so the inserted spaces are not trailing.
const unclosedTargetArb = fc
  .record({
    lineNo: lineNoArb,
    before: segmentsArb,
    target: fc
      .tuple(quotedContentArb, fc.constantFrom(...OUTSIDE_CHARS), quotedContentArb)
      .map(([a, b, c]) => a + b + c),
  })
  .chain((r) =>
    fc.record({
      offset: fc.integer({ min: 0, max: lastNonSpace(r.target) }),
      n: fc.integer({ min: 1, max: 10 }),
    }).map((o): InsideCase => ({ ...r, closed: false, after: [], ...o })),
  )

function buildInside(c: InsideCase, content: string): string {
  return render(c.before) + `"${content}` + (c.closed ? '"' : '') + render(c.after)
}

describe('Property 2: space rule', () => {
  it('(a) spaces outside quotes never change the code', () => {
    const arb = fc
      .record({ lineNo: lineNoArb, segments: segmentsArb, unclosed: fc.option(quotedContentArb) })
      .chain((r) => {
        const gapsArb = fc.tuple(
          ...r.segments.map((seg) => {
            const slots = gapSlots(seg)
            return fc.array(fc.integer({ min: 0, max: 3 }), { minLength: slots, maxLength: slots })
          }),
        )
        return fc.record({ a: gapsArb, b: gapsArb }).map((g) => ({ ...r, ...g }))
      })
    fc.assert(
      fc.property(arb, ({ lineNo, segments, unclosed, a, b }) => {
        const tail = unclosed === null ? '' : `"${unclosed}`
        const textA = render(segments, a) + tail
        const textB = render(segments, b) + tail
        expect(checksum(lineNo, textA)).toBe(checksum(lineNo, textB))
        // Removing every outside space is one of the layouts too.
        expect(checksum(lineNo, textA)).toBe(checksum(lineNo, render(segments) + tail))
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('(b) n spaces inside quotes add exactly 32*(n*p + n*(n-1)/2) + n*S to the total', () => {
    let changed = 0
    let runs = 0
    fc.assert(
      fc.property(fc.oneof(closedTargetArb, unclosedTargetArb), (c) => {
        const baseText = buildInside(c, c.target)
        const spaced = c.target.slice(0, c.offset) + ' '.repeat(c.n) + c.target.slice(c.offset)
        const spacedText = buildInside(c, spaced)

        // Reference counted values of the base line. For an unclosed target
        // the content's trailing spaces are dropped (the line ends there).
        const digits = values(String(c.lineNo))
        const head = [...digits, ...countedOf(c.before), QUOTE]
        const targetCounted = c.closed
          ? [...values(c.target), QUOTE]
          : values(c.target.slice(0, lastNonSpace(c.target) + 1))
        const base = [...head, ...targetCounted, ...countedOf(c.after)]
        const baseTotal = totalOf(c.lineNo, base)

        // Anchor: the reference model agrees with `checksum` on the base line.
        expect(checksum(c.lineNo, baseText)).toBe(codeOf(baseTotal))

        const k = head.length + c.offset // counted characters before the insertion point
        const p = k + 1
        const S = base.slice(k).reduce((sum, v) => sum + v, 0)
        const delta = 32 * (c.n * p + (c.n * (c.n - 1)) / 2) + c.n * S
        const spacedCode = checksum(c.lineNo, spacedText)
        expect(spacedCode).toBe(codeOf((baseTotal + delta) % 65536))

        runs++
        if (spacedCode !== codeOf(baseTotal)) changed++
      }),
      { numRuns: NUM_RUNS },
    )
    // Informational only (not asserted): how often the code itself changed.
    console.log(`Property 2 (b): code changed in ${String(changed)} of ${String(runs)} runs`)
  })

  it("(b') trailing spaces inside a final unclosed quote never change the code", () => {
    fc.assert(
      fc.property(
        lineNoArb,
        segmentsArb,
        quotedContentArb,
        fc.integer({ min: 1, max: 10 }),
        (lineNo, segments, content, n) => {
          const text = render(segments) + `"${content}`
          expect(checksum(lineNo, text + ' '.repeat(n))).toBe(checksum(lineNo, text))
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})
