# Design Document

## Overview

`repair-loop` is the checksum-guided repair engine of App A. It takes the raw OCR lines of one listing page plus a dialect plugin, and turns each line into a resolved `LineResult`: it splits the line number, text and printed code (tolerating OCR confusions), searches for the fewest confusion-map substitutions that make the dialect's checksum match the printed code and the text pass lint, filters candidates by a page-wide line-order check, and reports `VERIFIED`, `AMBIGUOUS` or `UNRESOLVED` with ranked candidates and an honest confidence note. A person can pick a candidate, type an edit (re-checked by checksum) or exclude a stray line. When the recovered program fails to boot with an error such as `?SYNTAX  ERROR IN 120`, the engine reopens the named line (and neighbouring `DATA` lines where relevant) and demotes the candidate that was chosen.

The engine is a new pure package, `@revenant/repair` (`packages/repair`), the first consumer of the `basic-core` and `checksum-engine` output. The later `ocr-adapters` spec produces `RawLine` values and calls the API defined here; the `apps` spec renders the result. The engine performs no file, network, clock or random I/O, so it runs unchanged in the browser.

The design has five parts:

1. **Split and normalise** (`split.ts`) — read a `RawLine` into a `Reading` of line-number, text and code positions, each with its raw index and alternatives drawn only from the dialect's confusion map.
2. **Search** (`search.ts`) — enumerate assignments level by level (fewest edits first), keep survivors whose checksum matches and whose text lints, stop at the first matching level plus one, honour the candidate cap, with an incremental checksum fast path.
3. **Line and page assembly** (`repair.ts`) — build each `LineRepair`, run the page-wide line-order pass, set statuses, and expose `repairPage` / `repairLine`.
4. **Interaction** (`select.ts`, `boot.ts`) — `chooseCandidate`, `editLine`, `excludeLine`, `exportable`, and the boot-failure parse and reopen.
5. **Synthetic noise** (`noise.ts`) — a seeded injector over `corpus/truth.json` for the integration and perf tests.

Two cross-package changes support the engine. `@revenant/core` gains an optional `linearChecksum` member on `DialectPlugin` (the incremental fast path, R3). `@revenant/dialects` provides that member for `compute-c64-proofreader-2` and gains two confusion pairs (`O`↔`D`, `O`↔`Q`). Both are additive; neither changes existing behaviour.

## Research and decisions

### Package placement: a new `@revenant/repair`, dialect injected (Req 1, assumption R1)

**Decision.** Put the engine in its own package, `@revenant/repair`, depending on `@revenant/core` only. The dialect arrives as a `DialectPlugin` argument; `@revenant/dialects` is a dev dependency of the tests.

- `structure.md` puts engine logic in `packages/*`, and the repair search is engine logic that both App A and future tooling use. It is not core: `@revenant/core` is described as "types, tokenizer, detokenizer, PRG, listing, lint", a stable type-and-primitive layer that the repair search, the OCR adapters and the dialects all build on. Putting a combinatorial search into core would make every consumer depend on it.
- Injecting the dialect (rather than importing `@revenant/dialects`) keeps the dependency arrow pointing one way: `@revenant/repair` → `@revenant/core`, and `@revenant/dialects` → `@revenant/core`, with no edge between repair and dialects at runtime. The `ocr-adapters` spec can then depend on `@revenant/repair` and choose the dialect itself. The `DialectPlugin` interface already carries everything the search needs: `checksum`, `codeAlphabet`, `confusionSets`, `parseListingLine` and (new) `linearChecksum`.

Trade-off: the tests must import `@revenant/dialects` to get a real plugin, and the browser bundle that uses repair must also bundle a dialect. Both are expected, and the alternative (repair depends on dialects) would force every repair consumer to take the whole dialect registry.

### Incremental checksum through a `linearChecksum` hook (Req 8, assumption R3)

The search evaluates up to tens of thousands of candidate texts per line, each differing from the reading by a few characters. Recomputing the full checksum for each is wasteful when the checksum is a weighted sum.

`docs/algorithm.md` describes `compute-c64-proofreader-2` as: seed the 16-bit total with the line number, then for each counted character add `value × position` (position is the 1-based count of counted characters, spaces outside quotes skipped and not counted), keep the total modulo 65536, fold with XOR and map nibbles to letters. So for a substitution of a non-space, non-quote character at a counted position `p` from value `a` to value `b`, the total changes by exactly `(b − a) × p` modulo 65536, and the fold and letter map turn the new total into the new code. Positions and the fold do not change, because a non-space, non-quote substitution neither skips nor unskips a space and does not flip the quote state.

**Decision.** Add an optional `linearChecksum` member to `DialectPlugin` in `@revenant/core`:

```ts
export interface LinearChecksum {
  readonly modulus: number
  /** Characters whose substitution can change other characters' weights. */
  readonly structural: string
  /** Base total and one weight per UTF-16 code unit of `text`. */
  analyse: (lineNo: number, text: string) => { total: number; weights: readonly number[] }
  /** Map a reduced total to the dialect's code string. */
  codeOf: (total: number) => string
}
```

`compute-c64-proofreader-2` implements it with `modulus = 65536`, `structural = ' "'` (space and quote), each weight the character's 1-based counted position (0 for a skipped outside-quote space), and `codeOf` the XOR fold and letter map. `analyse` reuses the scan already in `checksum.ts`; `checksum.ts` itself does not change, and a property asserts `codeOf(analyse(lineNo, text).total) === checksum(lineNo, text)` for all inputs (Req 8.3, Property 11). The weights are computed once per reading; the fast path then updates the total by `Σ (newValue − oldValue) × weight[i] (mod modulus)` for non-structural changes (Req 8.4) and falls back to a full `analyse` when a change touches a structural character or places one (Req 8.5). A dialect without `linearChecksum` uses `dialect.checksum` for every evaluation and gets deep-equal results (Req 8.6, Property 2).

This keeps the fast path inside the dialect's own description of its maths, so the engine never hard-codes the Proofreader algorithm.

### Level-by-level search with "best level plus one" (Req 6, assumption R6)

The search enumerates assignments by edit count: level 0 (the reading as-is), then every single substitution, then every pair, and so on up to `maxEdits` (default 4). It keeps the first level that yields a survivor (the **best level**), and also completes the next level so the confidence note can show whether a one-edit-cheaper-looking alternative exists — but the status is decided only from the best level (assumption R6), because a level of `n` evaluations holds about `n / 256` chance matches, and counting those toward the status would make almost every repaired line ambiguous.

The number of assignments at level `k` is the sum over size-`k` subsets of the uncertain positions of the products of their alternative counts, which grows fast. The candidate cap (`maxCandidates`, default 50,000 evaluations) bounds the work: when evaluations reach the cap the search stops, the line is marked capped, and only survivors at or below the fully-completed level are kept (Req 6.5). The completed level is the highest level `L` for which every assignment of edit count ≤ `L` was evaluated, so capped results never claim minimality they did not establish (Property 6).

Iteration order is fixed (uncertain positions by raw index, alternatives by UTF-16 code unit; Req 5.5) so results do not depend on confusion-map key/member order (Property 5).

### Confidence ranks, never adds (Req 5.4, 7, assumption R5)

Per `tech.md`, repair candidates come only from the static confusion map; an OCR engine's alternatives list is never used. Confidence (per-character, 0–1) does two things only: when a `confidenceThreshold` is set, a non-forced position whose confidence is at or above it is treated as certain and left out of the search (fewer uncertain positions, faster search); and a candidate's likelihood is the sum over its changed positions of `1 − confidence` (0.5 when a line has no confidence array), used only to break ties in ranking. Confidence never introduces a character the confusion map does not list, and never changes which checksum a candidate must match.

### Status from live candidates; the page order pass (Req 9)

A candidate is **live** when it is not demoted and its `orderOk` flag is true. The page pass sets `orderOk`: a candidate is order-compatible when some choice of one option from every other line's non-empty option set, placed with it, makes the line numbers strictly increase in page order. This is a feasibility check across lines, computed with a left-to-right minimal-increasing scan (see Components). When no global strictly-increasing choice exists the page ordering is `conflict`, every candidate keeps `orderOk` true (so the user still sees options), and the first blocking index is recorded (Req 9.3).

A line's status then comes from its live candidates at the lowest live edit count: exactly one → `VERIFIED` (auto-chosen); two or more → `AMBIGUOUS`; none → `UNRESOLVED`. Pinned lines (chosen or edited by a person) are `VERIFIED`; reopened lines are `AMBIGUOUS`/`UNRESOLVED` with no chosen candidate (Req 9.4–9.6).

### Boot-failure reopen (Req 11, assumption R7)

`?<NAME>  ERROR IN <lineNo>` is the C64 runtime error form. A `READ` of a bad `DATA` item is reported at the `DATA` line's number, while `?OUT OF DATA` is reported at the `READ` line's number (confirmed by [C64-Wiki, READ](https://www.c64-wiki.com/wiki/READ) and a [retrocomputing Q&A](https://retrocomputing.stackexchange.com/questions/4759); rephrased for compliance). So `reopenFromBootFailure` reopens the line whose chosen line number matches, plus, for a `DATA` line, its neighbouring `DATA` lines (the real culprit may be an adjacent `DATA` line whose values were misrepaired), and for `OUT OF DATA` every edited `DATA` line (a dropped/added value changes how many items `READ` consumes). Reopening demotes the chosen candidate, clears the choice and recomputes statuses. The exact screen wording and the DATA-line attribution are marked VERIFY and will be confirmed against headless `x64sc` during implementation; the function is pure and takes the screen text as a string, so the test needs no emulator.

### What is not repaired (Req 4.9)

The search only substitutes single characters for confusion-map members at positions that exist in the reading. It does not: insert or drop non-space characters; insert or drop spaces inside quotes; transpose characters; apply multi-character confusions (`rn`→`m`, `cl`→`d`); merge or split tokens (a line number fused to the text, a code split by a space); merge or split whole lines; or substitute a character whose confusion is not in the map. These are OCR segmentation and layout failures that a per-character, same-length substitution search cannot reach; they are the OCR adapter's and the user's job (manual edit). The design states this so the limits are explicit rather than discovered.

## Architecture

```mermaid
flowchart LR
  subgraph core["@revenant/core (existing + LinearChecksum type)"]
    capi["crunch, detokenize, lint, lintOk,\nparseListingLine, DialectPlugin,\nLinearChecksum (new)"]
  end
  subgraph dialects["@revenant/dialects (existing + linearChecksum + O/D,O/Q)"]
    plugin["computeC64Proofreader2\n(checksum, linearChecksum,\nconfusionSets)"]
  end
  subgraph rp["@revenant/repair (new, packages/repair)"]
    split["split.ts\nsplitRawLine, formatRawLine"]
    search["search.ts\nsearchLine (+ incremental)"]
    repair["repair.ts\nrepairLine, repairPage, pagePass"]
    select["select.ts\nchooseCandidate, editLine,\nexcludeLine, exportable"]
    boot["boot.ts\nparseBootFailure,\nreopenFromBootFailure"]
    noise["noise.ts\ninjectNoise"]
    idx["index.ts (barrel)"]
  end
  capi --> split
  capi --> search
  capi --> repair
  plugin -. argument .-> repair
  split --> search
  search --> repair
  repair --> select
  repair --> boot
  split --> noise
  split --> idx
  search --> idx
  repair --> idx
  select --> idx
  boot --> idx
  noise --> idx
  dialects -. tests only .-> rp
```

`@revenant/repair` depends on `@revenant/core` and takes a `DialectPlugin` by argument. It does not import `@revenant/dialects`, any app or the oracle. Tests import `@revenant/dialects` for a real plugin and read `corpus/truth.json` as data.

## Components and Interfaces

### packages/repair/src/split.ts

```ts
import { MVP_CHARSET_MIN, MVP_CHARSET_MAX, type DialectPlugin } from '@revenant/core'

/** One OCR line: the line number, the program text and the printed code. */
export interface RawLine {
  readonly text: string
  /** One confidence in 0..1 per UTF-16 code unit of `text`, when known. */
  readonly confidence?: readonly number[]
}

export type PositionKind = 'lineNo' | 'text' | 'code'

/** One source position carried through the search. */
export interface Position {
  readonly kind: PositionKind
  readonly rawIndex: number       // index into the RawLine text
  readonly read: string           // normalised character (uppercased, space-folded)
  readonly confidence: number | null
  readonly allowed: ReadonlySet<string>
  readonly alternatives: readonly string[]  // sorted, in `allowed`, !== read
  readonly forced: boolean        // read not in allowed: every candidate changes it
}

export interface Reading {
  readonly lineNoPositions: readonly Position[]
  readonly textPositions: readonly Position[]
  readonly codePositions: readonly Position[]
  readonly textSpacing: string    // the exact Text_Field, spaces preserved (Req 4.2)
}

export type SplitFailure =
  | { kind: 'split'; reason: 'too-few-tokens' | 'code-length' | 'dead-token' }
  | { kind: 'charset'; rawIndex: number; codePoint: number }

export type SplitResult =
  | { ok: true; reading: Reading }
  | { ok: false; failure: SplitFailure }

export class RepairInputError extends Error {
  readonly kind: 'confidence-length' | 'confidence-range'
  readonly lineIndex: number
  readonly charIndex?: number
}

/** Code length a dialect uses, derived from an empty-line checksum (R2). */
export function codeLength(dialect: DialectPlugin): number // dialect.checksum(0, '').length

export function splitRawLine(raw: RawLine, dialect: DialectPlugin): SplitResult
export function formatRawLine(line: { lineNo: number; text: string; code: string }): string
```

`splitRawLine` builds the normalised text (whitespace → single space, `a`–`z` → `A`–`Z`, each character keeping its raw index; assumption R4), trims, and finds the first run, last run and the span between as the line-number, code and text fields. For each position it computes the allowed set (digits / `codeAlphabet` / MVP_Charset) and the alternatives: the members of the confusion-map entries for the *raw* character and for the *normalised* character that lie in the allowed set and differ from the normalised character, de-duplicated and sorted by UTF-16 code unit. A lowercase letter reads as its uppercase form at zero edit cost but still offers the lowercase letter's confusions, so `l` (read as `L`) still offers `1` (R4). A line-number or code position that is neither allowed as-is nor has any alternative is a dead token → `split` failure (Req 4.5); a forced text position with no alternative → `charset` failure (Req 4.6).

### packages/repair/src/search.ts

```ts
import type { DialectPlugin } from '@revenant/core'
import type { Reading, Position } from './split.ts'

export interface Change {
  readonly rawIndex: number
  readonly from: string   // normalised character read
  readonly to: string     // character chosen
  readonly kind: 'lineNo' | 'text' | 'code'
}

export interface SearchCandidate {
  readonly lineNo: number
  readonly text: string
  readonly code: string
  readonly edits: number
  readonly changes: readonly Change[]
}

export interface SearchStats {
  readonly evaluations: number
  readonly completeLevel: number     // highest fully-evaluated edit count
  readonly bestLevel: number | null  // lowest level with a survivor
  readonly capped: boolean
  readonly lintRejected: number      // checksum matched but lint failed
}

export interface SearchResult {
  readonly candidates: readonly SearchCandidate[]  // survivors, edits <= completeLevel
  readonly stats: SearchStats
}

export function searchLine(
  reading: Reading,
  dialect: DialectPlugin,
  maxEdits: number,
  maxCandidates: number,
): SearchResult
```

`searchLine` enumerates assignments by edit count. At each level it iterates size-`k` subsets of the uncertain positions and the cartesian product of their alternatives (forced positions are always in the changing set). For each assignment it forms the candidate line number (from the line-number positions), text (text positions spliced into `textSpacing`) and code (code positions), rejects a line number with a leading zero or above 63999 and a text starting with a digit, computes the checksum (incremental where possible), and when the code matches and `lintOk(text)` holds records a survivor; a checksum match that fails lint increments `lintRejected`. It counts every checksum evaluation against `maxCandidates`. It completes the best level, then level best+1 (capped by `maxEdits`), then stops; or stops early when evaluations hit the cap, setting `capped` and `completeLevel` to the last fully-finished level. The incremental total is kept per assignment by composing per-position deltas; a structural change forces a full `analyse` of that candidate.

### packages/repair/src/repair.ts

```ts
import type { Candidate, DialectPlugin, LineResult, LineStatus } from '@revenant/core'

export interface RepairOptions {
  readonly maxEdits?: number            // default DEFAULT_MAX_EDITS (4)
  readonly maxCandidates?: number       // default DEFAULT_MAX_CANDIDATES (50_000)
  readonly confidenceThreshold?: number // default: none
}
export const DEFAULT_MAX_EDITS = 4
export const DEFAULT_MAX_CANDIDATES = 50_000
export const MAX_EDITS_LIMIT = 8

export type Resolution = 'auto' | 'chosen' | 'edited' | 'excluded' | 'none'
export type CandidateOrigin = 'search' | 'manual'

/** A core Candidate plus repair bookkeeping. */
export interface RepairCandidate extends Candidate {
  readonly origin: CandidateOrigin
  readonly changes: readonly Change[]
  readonly likelihood: number
  orderOk: boolean
  demoted: boolean
}

export interface ConfidenceNote {
  readonly liveCount: number
  readonly bestLiveCount: number
  readonly bestLiveEdits: number | null
  readonly lintRejected: number
  readonly orderRejected: number
  readonly evaluations: number
  readonly capped: boolean
  readonly codeSpace: number        // Code_Alphabet length ** Code_Length
  readonly expectedChanceMatches: number  // evaluations / codeSpace
}

export type UnresolvedReason =
  | 'split' | 'charset' | 'no-match' | 'capped' | 'ordered-out' | 'reopened'

export interface LineRepair {
  readonly source: RawLine
  readonly reading: Reading | null
  status: LineStatus
  readonly candidates: RepairCandidate[]
  chosen?: RepairCandidate
  resolution: Resolution
  reopened: boolean
  unresolvedReason?: UnresolvedReason
  readonly note: ConfidenceNote
  readonly stats: SearchStats
}

export type PageOrdering =
  | { kind: 'ok' }
  | { kind: 'conflict'; firstBlockingIndex: number }

export interface PageRepair {
  readonly dialect: string
  readonly options: Required<Pick<RepairOptions, 'maxEdits' | 'maxCandidates'>> & {
    readonly confidenceThreshold: number | null
  }
  readonly lines: LineRepair[]
  ordering: PageOrdering
}

export function repairLine(raw: RawLine, dialect: DialectPlugin, options?: RepairOptions): LineRepair
export function repairPage(lines: readonly RawLine[], dialect: DialectPlugin, options?: RepairOptions): PageRepair

export class RepairOptionsError extends Error {
  readonly kind: 'max-edits' | 'max-candidates' | 'confidence-threshold'
}
```

`repairLine` validates options and confidence (Req 3), splits, and on a split/charset failure returns a `LineRepair` with `reading: null`, status `UNRESOLVED` and the matching reason. Otherwise it searches, turns survivors into `RepairCandidate`s (`origin: 'search'`, `lintOk: true`, `orderOk: true`, `demoted: false`, `likelihood` per Req 7.2), ranks them (Req 7.1) and builds the note. As a single line it has no page context, so its status comes from the search alone (one lowest-edit candidate → `VERIFIED`; several → `AMBIGUOUS`; none → `UNRESOLVED` with `no-match`/`capped`).

`repairPage` runs `repairLine` per line, then `pagePass`, then sets every status (Req 9). `pagePass` computes `orderOk` per candidate. For order feasibility it uses: given per-line option sets of line numbers, a strictly-increasing system of distinct representatives exists iff the greedy left-to-right "smallest option strictly greater than the previous pick" scan succeeds; a candidate at line `i` is order-compatible iff the greedy scan of the lines before `i` (their full option sets) leaves a previous value below the candidate and the greedy scan of the lines after `i` can continue above it. Pinned lines contribute only their chosen number; excluded lines contribute nothing. When the global greedy scan fails, ordering is `conflict` with the first blocking index and all `orderOk` stay true (Req 9.3).

### packages/repair/src/select.ts

```ts
export function chooseCandidate(page: PageRepair, lineIndex: number, candidateIndex: number): PageRepair

export type EditOutcome =
  | { ok: true; page: PageRepair }
  | { ok: false; page: PageRepair; reason:
      'invalid-line-number' | 'leading-digit' | 'dialect-rejected' | 'code-required' | 'checksum-mismatch' }

export function editLine(
  page: PageRepair,
  lineIndex: number,
  edit: { lineNo: number; text: string; code?: string },
  dialect: DialectPlugin,
): EditOutcome

export function excludeLine(page: PageRepair, lineIndex: number): PageRepair
export function exportable(page: PageRepair): boolean

export class RepairSelectionError extends Error {
  readonly kind: 'line-index' | 'candidate-index'
}
```

All four return new `PageRepair` values (structuralClone-style copies; Req 2.5, 2.6) and recompute the page pass and statuses. `editLine` accepts an edit when the line number is 0–63999, the text does not start with a digit, `dialect.checksum` accepts it, and the computed code equals `edit.code` (when given) or one of the codes the reading's code token can stand for (its alternatives expanded; when no reading exists and no `code` is given, `code-required`). An accepted edit adds a `manual` candidate with `edits` = Levenshtein distance between the reading's typed line and the edited typed line (plain two-row dynamic-programming edit distance over characters, defined in this file), makes it chosen with resolution `edited`. `excludeLine` sets resolution `excluded` and clears the choice; a later choose/edit re-includes the line.

### packages/repair/src/boot.ts

```ts
export interface BootFailure { readonly message: string; readonly lineNo: number }

export function parseBootFailure(screen: string): BootFailure | null

export function reopenFromBootFailure(
  page: PageRepair,
  failure: BootFailure,
  dialect: DialectPlugin,
): { page: PageRepair; reopened: readonly number[] }
```

`parseBootFailure` scans with `/\?([A-Z][A-Z' ]*?)\s+ERROR\s+IN\s+(\d{1,5})/g` over the uppercased screen, returns the last match (the most recent error line), collapsing internal runs of spaces in the name to one. `reopenFromBootFailure` finds the non-excluded line whose chosen line number equals `failure.lineNo`, adds neighbouring `DATA` lines when it is a `DATA` line (tokenize the chosen text with `dialect.tokenize` and look for the `DATA` token byte `0x83`), adds every edited `DATA` line for `OUT OF DATA`, demotes each target's chosen candidate, clears the choice, sets `reopened` and recomputes. It returns the sorted target indices (Req 11.7) and, when nothing matches, the input page deep-equal with an empty list (Req 11.8).

### packages/repair/src/noise.ts

```ts
export interface NoiseProfile {
  readonly maxSubstitutions: number     // default 3
  readonly extraSpaceRate: number
  readonly lowercaseRate: number
  readonly withConfidence: boolean
  readonly keptConfidence: readonly [number, number]      // e.g. [0.85, 1]
  readonly changedConfidence: readonly [number, number]   // e.g. [0.2, 0.7]
}

export interface InjectedLine {
  readonly raw: RawLine
  readonly truth: { readonly lineNo: number; readonly text: string; readonly code: string }
  readonly changes: readonly Change[]
  readonly label: 'synthetic'
}

export function injectNoise(
  truth: readonly { lineNo: number; text: string; code: string }[],
  seed: number,
  profile?: Partial<NoiseProfile>,
  dialect?: DialectPlugin,
): readonly InjectedLine[]
```

A small seeded PRNG (a pure `mulberry32`-style integer generator defined in this file, no `Math.random`) drives every choice, so output is a deterministic function of `(truth, seed, profile)` (Req 12.4). Each line starts as the Typesetter row text (`<typed line>` padded to 79, six spaces, the code), then up to `maxSubstitutions` characters are replaced by members of their confusion sets, letters lowercased at `lowercaseRate`, and extra spaces inserted between tokens at `extraSpaceRate`. With `withConfidence`, kept and changed characters get confidence from the two ranges. Everything is labelled `synthetic`.

### packages/repair/src/index.ts (barrel)

Re-exports (each with a `.ts` path): `repairPage`, `repairLine`, `splitRawLine`, `formatRawLine`, `chooseCandidate`, `editLine`, `excludeLine`, `exportable`, `parseBootFailure`, `reopenFromBootFailure`, `injectNoise`, the constants `DEFAULT_MAX_EDITS`, `DEFAULT_MAX_CANDIDATES`, `MAX_EDITS_LIMIT`, the errors `RepairInputError`, `RepairOptionsError`, `RepairSelectionError`, and all result/option types.

### @revenant/core and @revenant/dialects changes

- `packages/core/src/types.ts`: add the `LinearChecksum` interface and an optional `linearChecksum?: LinearChecksum` member to `DialectPlugin`; export the type from `src/index.ts`. Optional, so existing plugins and tests are unaffected.
- `packages/dialects/compute-c64-proofreader-2/`: add `linear.ts` exporting a `LinearChecksum` built from the scan in `checksum.ts` (shared helper, no behaviour change to `checksum`), wire it into the plugin, and add `O`↔`D`, `O`↔`Q` to `confusion-sets.ts` (symmetric, frozen).

## Data Models

- **RawLine** `{ text, confidence? }` — the only input per line; `confidence` length must equal `text` length.
- **Reading** — line-number, text and code `Position[]` plus the exact `textSpacing`. A position carries its raw index, normalised character, allowed set, sorted alternatives and forced flag.
- **SearchCandidate / RepairCandidate** — `RepairCandidate` is the `@revenant/core` `Candidate` (`lineNo`, `text`, `code`, `edits`, `lintOk`) plus `origin`, `changes`, `likelihood`, mutable `orderOk` and `demoted`.
- **LineRepair** — `source`, `reading`, `status` (`LineStatus` from core), `candidates`, `chosen?`, `resolution`, `reopened`, `unresolvedReason?`, `note`, `stats`. Interoperates with core's `LineResult` (same `source`/`status`/`candidates`/`chosen` shape, with `source` a `RawLine` rather than a `ListingLine`).
- **PageRepair** — `dialect` id, resolved `options`, `lines`, `ordering`. Plain data (Req 2.6): no functions, survives `structuredClone`.
- **ConfidenceNote** — counts and the `codeSpace`/`expectedChanceMatches` caveat (Req 7.3, 7.4).
- **BootFailure** `{ message, lineNo }`.
- **LinearChecksum** (in core) — `modulus`, `structural`, `analyse`, `codeOf`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Search soundness

For all Raw_Lines, dialects and option values, every `search`-origin Repair_Candidate satisfies the Survivor conditions — its line number has no leading zero and is at most 63999, its text does not start with a digit, `dialect.checksum(lineNo, text)` equals its code, and `lintOk(text)` is true — and its `edits` equals the length of its `changes`; and every `VERIFIED` line with resolution `auto` has exactly one Live_Candidate at its lowest live Edit_Count.

**Validates: Requirements 6.3, 6.4, 7.1, 9.6, 14.1**

### Property 2: Minimal repair and brute-force agreement

For all short Raw_Lines (few uncertain positions), the set of `search`-origin Repair_Candidates equals the Survivors found by brute-force enumeration of all Assignments up to the Complete_Level using `dialect.checksum`; no Survivor exists below the Best_Level; and the candidates, statuses and stats are deep-equal whether or not the dialect provides a Linear_Checksum.

**Validates: Requirements 6.1, 6.2, 6.3, 8.3, 8.6, 14.2**

### Property 3: Identity

For all lines formatted with `formatRawLine` whose code equals `dialect.checksum(lineNo, text)`, whose text passes `lintOk` and does not start with a digit, `repairLine` returns status `VERIFIED` with a chosen candidate of 0 edits whose line number, text and code equal the line.

**Validates: Requirements 4.8, 6.1, 9.6, 14.3**

### Property 4: Recovery under confusion noise

For all such truthful lines with `e` confusion-map substitutions at distinct positions, `e` at most `maxEdits`, and an uncapped search, either the truth line is among the Repair_Candidates, or some Repair_Candidate has at most `e − 2` edits (a strictly cheaper collision).

**Validates: Requirements 6.1, 6.3, 14.4**

### Property 5: Determinism and order independence

For all pages, `repairPage` returns deep-equal results when called twice, and when the dialect's Confusion_Sets keys and set members are supplied in a different order.

**Validates: Requirements 5.5, 6.8, 14.5**

### Property 6: Cap honoured

For all Raw_Lines and Search_Budgets, the recorded Evaluations never exceed the Search_Budget, and when a line is Capped its Complete_Level is below the level at which an uncapped search would have stopped (best level plus one).

**Validates: Requirements 6.5, 6.6, 14.6**

### Property 7: Page ordering filter

For all small pages of per-line option sets, each candidate's `orderOk` equals a brute-force search over strictly-increasing choices of one option per non-empty set, and the page ordering is `conflict` exactly when no such choice exists.

**Validates: Requirements 9.2, 9.3, 14.7**

### Property 8: Reopen correctness

For all pages with chosen candidates and Boot_Failures, after `reopenFromBootFailure` every targeted line has lost its chosen candidate, its previous chosen candidate is demoted and is not chosen again, and its status is not `VERIFIED`; and every non-targeted line that was a Pinned_Line or excluded keeps its resolution and chosen candidate.

**Validates: Requirements 11.3, 11.4, 11.6, 14.8**

### Property 9: Split round trip

For all lines with a line number 0–63999, an MVP_Charset text with no leading or trailing space, and a Code_Length code of Code_Alphabet letters, splitting `formatRawLine` of the line — with extra spaces or tabs added between tokens and at both ends and any letters lowercased — yields a Reading whose line number, text and code equal the line.

**Validates: Requirements 4.1, 4.2, 4.8**

### Property 10: Noise injector determinism

For all truths, seeds and profiles, `injectNoise` returns deep-equal results on repeated calls, and every injected change replaces a character only with a member of its Confusion_Sets entry.

**Validates: Requirements 12.2, 12.4**

### Property 11: Linear checksum agrees with the checksum

For all line numbers 0–63999 and MVP_Charset texts, `codeOf(analyse(lineNo, text).total)` equals `checksum(lineNo, text)`, and for any single non-structural substitution the delta-updated total maps to the same code as a full recompute.

**Validates: Requirements 8.2, 8.3, 8.4**

## Error Handling

- **Input and option errors** throw before any search: `RepairInputError` (`confidence-length` with the line index, `confidence-range` with line and char index) and `RepairOptionsError` (`max-edits`, `max-candidates`, `confidence-threshold`). `repairPage` validates options once, then each line's confidence as it is read, so the first bad line index is reported (Req 3).
- **Unreadable lines** are data, not exceptions: a line that cannot be split or has a forced charset position becomes an `UNRESOLVED` `LineRepair` with reason `split` or `charset` (Req 4.5, 4.6), so one bad line never aborts a page.
- **No match / capped** are statuses, not errors: `UNRESOLVED` with reason `no-match` or `capped` (Req 6.7).
- **Selection errors** (`RepairSelectionError` `line-index`/`candidate-index`) are thrown for out-of-range indices (programming errors); edit *rejections* are returned as `EditOutcome.ok === false` with a reason and the unchanged page (Req 10.2, 10.5).
- **Boot parse miss** returns `null`; a reopen that matches nothing returns the page unchanged with an empty index list (Req 11.2, 11.8).
- Every mutating function returns a fresh value and leaves its arguments untouched (Req 2.5); results are plain data (Req 2.6).

## Testing Strategy

Property-based tests come first for this pure, input-varying logic (`testing.md`): one property per `packages/repair/test/properties/pNN-*.test.ts` file, `fast-check`, at least 100 runs, headed `// Feature: repair-loop, Property N: <statement>` and a `**Validates: Requirements X.Y**` line. Properties 1–11 above each map to one file. Generators build readings and pages in memory and keep each test file under 10 listing-shaped lines (Req 14.10); larger inputs come from `corpus/truth.json`.

Unit and example tests (optional, `*`) cover: each split failure and charset case; `formatRawLine`; the option/input validators; `chooseCandidate`/`editLine`/`excludeLine`/`exportable` including every `EditOutcome` reason and the `RepairSelectionError` cases; `parseBootFailure` on `SYNTAX`, `OUT OF DATA`, `UNDEF'D STATEMENT`, multi-error screens and no-match; `reopenFromBootFailure` DATA-neighbour and `OUT OF DATA` targeting; and the `LinearChecksum` example values from `docs/algorithm.md`.

Integration test (`test/integration/corpus-recovery.test.ts`): run `injectNoise` over `corpus/truth.json` for 20 fixed seeds, with and without synthetic confidence, repair each page, and print the five recovery counts labelled synthetic and explicitly not a G1 result; assert the counts sum to the line count and every candidate meets the Survivor conditions, with no recovery-rate assertion (Req 12.5, 12.6).

Performance test: `test/perf/page.perf.test.ts` in the Perf_Project asserts the noisy 32-line corpus page repairs within 3,000 ms (Req 13). No wall-clock assertion appears in any `unit` test.

PBT is appropriate here because the engine is pure logic with large input spaces (strings, confusion assignments, page option sets) and clear universal guarantees (soundness, minimality, round trips, determinism). The boot-screen wording and the DATA-line attribution are the only external facts; they are VERIFY items checked once against `x64sc` during implementation and recorded in the Decisions_Log, and `parseBootFailure`/`reopenFromBootFailure` are tested as pure functions over screen strings with no emulator.

### VERIFY items (confirmed during implementation, recorded in `docs/decisions.md`)

- The exact C64 runtime error wording and spacing (`?SYNTAX  ERROR IN <n>`) and that a bad-`DATA` `READ` is reported at the `DATA` line while `?OUT OF DATA` is reported at the `READ` line.
- The default `maxCandidates` of 50,000 repairs the noisy corpus page within 3,000 ms on the development machine; adjust the default or the profile and record the result if it does not.
