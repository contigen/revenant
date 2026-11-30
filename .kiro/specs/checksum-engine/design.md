# Design Document

## Overview

`checksum-engine` delivers the first concrete BASIC dialect for Revenant, `compute-c64-proofreader-2`, which reproduces the two-letter checksum that COMPUTE!'s "The New Automatic Proofreader for Commodore" (COMPUTE! issue 70, March 1986, page 91) prints beside each C64 program line. The dialect implements the `DialectPlugin` interface from `@revenant/core` and is the piece the later OCR and repair-loop specs use to decide whether a recovered line is correct.

The work spans three deliverables plus their verification:

1. **Dialect_Package** (`@revenant/dialects` at `packages/dialects`) — a single workspace package that holds one subdirectory per dialect. The Proofreader dialect lives at `packages/dialects/compute-c64-proofreader-2/`.
2. **Oracle_Harness** (`@revenant/oracle` at `tools/oracle`) — a Node module that boots headless `x64sc`, installs the genuine Proofreader from a git-ignored loader, types batches of test lines, and reads each displayed checksum from screen RAM.
3. **Algorithm_Study** — a clean-room disassembly of the installed routine from emulator memory, written up in the developer's own words in `docs/algorithm.md`, resolving the details the magazine leaves unstated.

The guiding constraint is fidelity to ground truth. The magazine states the checksum's shape but not several decisive details. Rather than guess, the TypeScript `checksum` is required to agree with the Proofreader itself, observed through the Oracle_Harness. Property-based tests (`fast-check`) carry the verification: oracle agreement, the space rule, transposition sensitivity, and a generic plugin-conformance suite. A hard stop rule halts the feature and asks the human if the Proofreader cannot be obtained or matched.

A second constraint is legal hygiene. The transcribed loader, any disassembly, the machine-language binary, emulator dumps, and all Commodore ROMs stay under `local/` (git-ignored) or a temp directory and are never committed; `docs/algorithm.md`, the steering file, and the confusion-set data carry only the developer's own words and data.

### What the magazine states, and what it does not

The article describes the algorithm in prose (content rephrased from the [COMPUTE! article](https://www.atarimagazines.com/compute/issue70/096_1_The_New_Automatic_Proofreader_For_Commodore.php); rephrased for compliance with licensing restrictions):

- The routine wedges into the ROM CRUNCH vector, so it runs on the line **as typed, before tokenization** — abbreviations such as `?` for `PRINT` are seen literally and change the result.
- The checksum is **seeded from the current line number's low and high bytes**.
- It **scans the line, multiplying each character's value by its position** and adding the product to a two-byte running total.
- **Spaces outside quotes are ignored; spaces inside quotes are counted.**
- The two bytes are combined with **XOR** and shown as **two letters** in reverse video.
- It **catches transposition errors** because the checksum is position-sensitive.
- It is **incompatible with the pre-1986 Proofreader**.

The article does **not** state (these are the Unknown_Facts, Req 3.8, resolved by the Algorithm_Study against the oracle):

- (a) whether the line-number digits are themselves scanned as text characters in addition to seeding the total;
- (b) whether the position counter advances on skipped (ignored) spaces, and whether it is 0- or 1-based;
- (c) how the two-byte running total overflows or is reduced (wrap at 16 bits, or some narrower modulus);
- (d) the exact mapping from the single XORed byte to the two displayed letters, and therefore the full Code_Alphabet;
- (e) where the code sat in the original magazine column — which does not constrain Revenant's own Listing_Layout.

The requirements fix none of (a)–(e). The design lists the hypotheses to test (see Correctness Properties and the Algorithm_Study section); the oracle decides.

## Architecture

```mermaid
flowchart LR
  subgraph core["@revenant/core (existing)"]
    coreApi["parseListingLine, crunch,\nassemblePrg, parsePrg,\nDialectPlugin, ListingLine"]
  end

  subgraph dialects["@revenant/dialects (packages/dialects)"]
    cs["compute-c64-proofreader-2/checksum.ts\nchecksum(lineNo, text)"]
    conf["compute-c64-proofreader-2/confusion-sets.ts\n(data)"]
    plugin["compute-c64-proofreader-2/index.ts\nDialectPlugin value"]
    barrel["src/index.ts (barrel)"]
    conform["test/conformance.ts\ngeneric DialectPlugin suite"]
  end

  subgraph oracle["@revenant/oracle (tools/oracle)"]
    x64["x64sc.ts (vendored driver)"]
    orc["oracle.ts\ninstall Proofreader, type lines,\nread screen code"]
  end

  local[("local/proofreader.bas\n(git-ignored)")]

  coreApi --> cs
  coreApi --> plugin
  conf --> plugin
  cs --> plugin
  plugin --> barrel
  coreApi --> orc
  local --> orc
  x64 --> orc
  plugin -. verified against .-> orc
  plugin -. verified by .-> conform
```

Data flow at verification time: the oracle-agreement test generates a line, asks `checksum(lineNo, text)` for the TypeScript answer and the Oracle_Harness for the Proofreader's own answer, and asserts they are equal. The space-rule, transposition, and conformance tests exercise `checksum` alone and are pure and fast.

**Dependency direction.** `@revenant/dialects` and `@revenant/oracle` both depend on `@revenant/core`; neither depends on the other at runtime. The oracle-agreement test (which needs both) lives in the Dialect_Package test tree and imports the oracle as a dev dependency, so the dialect's own package stays free of the emulator driver.

### Package-layout decision (one `@revenant/dialects` vs one package per dialect)

**Decision: a single package `@revenant/dialects` at `packages/dialects`, with one subdirectory per dialect** (`packages/dialects/compute-c64-proofreader-2/`). Rationale:

- The existing `pnpm-workspace.yaml` globs `packages/*` (one level). A separate package at `packages/dialects/compute-c64-proofreader-2` would need a deeper `packages/*/*` glob and a `package.json` per dialect; Req 1.6 asks to avoid adding a deeper glob. A single `packages/dialects` package is discovered as-is.
- Dialects share a test harness (the generic conformance suite) and the same dev-dependency set; one package avoids duplicating that across a growing list of publications.
- The handoff's literal path `packages/dialects/compute-c64-proofreader-2` is preserved as the dialect's directory inside the package, and the Save_Hook matcher `packages/dialects/**/checksum*` still matches `packages/dialects/compute-c64-proofreader-2/checksum.ts`.

Trade-off: all dialects version together. That is acceptable for an internal, unpublished monorepo package; if a dialect ever needs independent publishing, it can be split out later.

### Oracle x64sc-driver decision (reuse vs self-contained)

**Decision: the Oracle_Harness vendors its own trimmed x64sc driver in `tools/oracle/src/x64sc.ts`, adapted from the proven `packages/core/test/helpers/x64sc.ts`, and stays self-contained.** Rationale:

- The core harness lives under `packages/core/test/` and is test-only; it is not part of `@revenant/core`'s published surface, so importing it across package boundaries would reach into another package's test tree.
- The shared emulator bridge (`packages/emulator-bridge`) is owned by a later spec (05). Building that abstraction now would be premature (YAGNI); a small vendored driver is the smaller, reversible step.
- The vendored driver reuses the hard-won mechanics already recorded in `docs/decisions.md`: `+logcolorize` when stdout is not a TTY (VICE 3.10 crash), `-keybuf` PETSCII encoding, the text remote monitor, screen-RAM decode, and a hard per-session timeout.

Trade-off: two copies of the driver until spec 05 consolidates them. The duplication is isolated to one file and is called out in `docs/decisions.md` so the later spec can remove it.

### Loader-installation decision (type vs inject)

**Decision (to VERIFY during implementation): assemble the loader to a temporary `.prg` with core's `crunch`/`assemblePrg` and `-autostart` it, falling back to typing via `-keybuf` if autostart proves unreliable.** Rationale: the loader is a multi-line DATA-heavy program; typing it through `-keybuf` is slow and error-prone, whereas the loader's text is all MVP_Charset and tokenizes with `crunch`, so `assemblePrg` can build a loadable image. After autostart the harness issues `RUN` (or the autostart runs it) and waits for `PROOFREADER ACTIVE` on screen. This is marked VERIFY because autostart/RUN timing and the NEW self-erase must be observed to land before test lines are typed.

## Components and Interfaces

### packages/dialects/compute-c64-proofreader-2/checksum.ts

```ts
import { crunch } from '@revenant/core' // only if the algorithm needs token context; see note

/** Characters a Proofreader_Code may contain (resolved by the Algorithm_Study). */
export const CODE_ALPHABET: string // e.g. the 16 letters the nibble map yields — VERIFY
/** A Proofreader_Code is this many characters (two, per the article). */
export const CODE_LENGTH = 2

export class ChecksumInputError extends Error {
  readonly kind: 'line-number-range' | 'charset'
  readonly lineNo?: number
  readonly offset?: number // 0-based offset of first offending char (charset)
  readonly codePoint?: number
}

/**
 * Proofreader_Code for a line as it would be typed (Req 3). Pure and
 * deterministic (Req 2.6). Throws ChecksumInputError for a line number
 * outside 0–63999 or text with a non-MVP_Charset character (Req 2.8).
 *
 * The body implements the algorithm recovered by the Algorithm_Study:
 * seed a 16-bit total from the line number's low/high bytes (Req 3.2),
 * scan the typed text accumulating value*position (Req 3.3) while ignoring
 * spaces outside quotes and counting them inside quotes (Req 3.4/3.5),
 * XOR the two bytes (Req 3.6), and map the result to CODE_LENGTH letters
 * (Req 3.6). The resolutions of Unknown_Facts (a)-(d) are fixed here from
 * docs/algorithm.md, NOT guessed in the requirements (Req 3.8/3.9).
 */
export function checksum(lineNo: number, text: string): string
```

Note on tokenization: the article says the routine runs _before_ CRUNCH, so the checksum is over the typed characters, not token bytes. The implementation therefore scans `text` directly and does not call `crunch`; the `?`/`PRINT` distinction (Req 3.7) falls out because `?` and `PRINT` are literally different typed text. The Algorithm_Study confirms whether any quote-state tracking is needed to apply the space rule (Req 3.4/3.5) and records it.

### packages/dialects/compute-c64-proofreader-2/confusion-sets.ts

```ts
/** OCR confusion map: source char -> chars OCR may read it as (Req 4). Data only. */
export const CONFUSION_SETS: Record<string, string[]> = {
  '0': ['O', 'D', 'Q'],
  '1': ['I', 'l', '|', '7'],
  '5': ['S'],
  '8': ['B'],
  '2': ['Z'],
  '6': ['G'],
  ',': ['.', ';'],
  ':': [';'],
  '"': ["'"],
  // Tuned later by the repair-loop spec. No listing text is embedded here.
}
```

### packages/dialects/compute-c64-proofreader-2/index.ts

```ts
import {
  crunch,
  parseListingLine,
  type DialectPlugin,
  type ListingLine,
} from '@revenant/core'
import { CODE_ALPHABET, CODE_LENGTH, checksum } from './checksum'
import { CONFUSION_SETS } from './confusion-sets'

export const computeC64Proofreader2: DialectPlugin = {
  id: 'compute-c64-proofreader-2',
  codeAlphabet: CODE_ALPHABET,
  confusionSets: CONFUSION_SETS,
  parseListingLine: (raw: string): ListingLine | null =>
    parseListingLine(raw, CODE_ALPHABET, CODE_LENGTH),
  checksum,
  tokenize: (text: string): Uint8Array => crunch(text),
  emulatorProfile: 'c64',
}
```

### packages/dialects/src/index.ts (barrel)

Re-exports `computeC64Proofreader2` (and, as more dialects are added, each dialect's plugin). This is the `@revenant/dialects` root entry point (Req 1.7).

### tools/oracle/src/oracle.ts

```ts
export interface OracleLine {
  readonly lineNo: number
  readonly text: string
}
export interface OracleResult {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}

/** True when x64sc is on PATH and local/proofreader.bas exists (Req 8.6). */
export function oracleAvailable(): boolean

/**
 * Boot x64sc, install+run the Proofreader from local/proofreader.bas, wait
 * for PROOFREADER ACTIVE, then type each line and read its two-letter code
 * from screen RAM. Many lines share one session (Req 8.4). Hard timeout and
 * guaranteed emulator termination (Req 8.5). Throws (not hangs) on failure;
 * callers skip when `oracleAvailable()` is false.
 */
export async function runOracle(
  lines: readonly OracleLine[],
): Promise<OracleResult[]>
```

The Proofreader prints its code in reverse video at the top-left of the screen; the harness reads the two screen-code cells there and decodes them with the screen-code table already in the vendored driver. The exact cells and the "code has refreshed for this line" synchronisation are VERIFY items recorded in `docs/decisions.md`.

### tools/oracle/src/x64sc.ts (vendored driver)

A trimmed copy of the core harness: `findX64sc()`, `toKeybuf()`, `screenCodeToText()`, `decodeScreen()`, the remote-monitor client, and `runX64scSession()`, carrying the `+logcolorize` and timeout behaviour. Only the parts the oracle needs are kept.

### packages/dialects/test/conformance.ts

```ts
import type { DialectPlugin } from '@revenant/core'
/** Generic suite every DialectPlugin must pass for its own checksum (Req 9.5). */
export function runConformanceSuite(
  plugin: DialectPlugin,
  codeLength: number,
): void
```

## Data Models

- **DialectPlugin** (from `@revenant/core`): `{ id, codeAlphabet, confusionSets, parseListingLine, checksum, tokenize, emulatorProfile }` — the contract the Proofreader_Dialect satisfies (Req 2.1).
- **ListingLine** (from `@revenant/core`): `{ lineNo, text, code, confidence? }` — returned by `parseListingLine`.
- **CONFUSION_SETS**: `Record<string, string[]>` — source char to confusable chars (Req 4).
- **CODE_ALPHABET / CODE_LENGTH**: the resolved code character set and length (Req 2.2, 3.6).
- **OracleLine / OracleResult**: `{ lineNo, text }` in, `{ lineNo, text, code }` out (Req 8.3).
- **ChecksumInputError**: `{ kind, lineNo?, offset?, codePoint? }` (Req 2.8).
- **Listing_Layout** (text form): `"<lineNo> <program text> <code>"` — line number, one space, text, whitespace, two-letter code in a trailing column; the code is not part of the typed text (Req 5.1). The pipeline's `text` field is the program text between the line number and the code (Req 5.2).

## Correctness Properties

_A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees._

The acceptance-criteria testability prework is recorded in context via the `prework` tool. The checksum is a pure function over typed text with strong universal properties, so property-based testing applies. The oracle-agreement property is the ground-truth check; the space-rule and transposition properties pin documented behaviours; the conformance properties hold for any `DialectPlugin`. Each property-based test uses `fast-check`, runs at least 100 iterations unless a time budget forces fewer (the oracle-agreement property, which drives an emulator, chooses its run count to fit the session budget and says so), and is tagged `Feature: checksum-engine, Property {n}: {statement}`.

**Shared generators.**

- `mvpChar` — a character in `$20`–`$5F`.
- `mvpText` — 0–80 `mvpChar`s (the typed program text).
- `lineNo` — an integer in 0–63999.
- `quotedMvpText` — `mvpText` biased to include balanced `"…"` segments, so the space rule inside and outside quotes is exercised.
- `plugin` — a `DialectPlugin` under test (the Proofreader_Dialect for this feature).

### Property 1: Oracle agreement

For all generated lines (`lineNo`, `mvpText`), when the Oracle_Harness is available, `checksum(lineNo, text)` equals the Oracle_Code the Proofreader displays for the same line. Lines are batched into one emulator session and the number of generated cases is chosen to fit the session time budget; when the oracle is unavailable the property is skipped, not failed.
**Validates: Requirements 9.1, 9.2, 3.1, 3.2, 3.3, 3.6, 3.7, 3.8, 3.9** (fast-check, run count set by the session budget)

### Property 2: Space rule

For all generated lines, inserting or deleting any number of space characters **outside** quotation marks leaves `checksum(lineNo, text)` unchanged; and for text containing a quotation-mark segment, changing the count of spaces **inside** that segment changes the code according to the resolved algorithm (inside-quote spaces are counted). The inside-quote direction is stated precisely from `docs/algorithm.md`, not approximated.
**Validates: Requirements 3.4, 3.5, 9.3**

### Property 3: Transposition sensitivity

For all generated lines of length ≥ 2, swapping a randomly chosen pair of **adjacent, different** characters changes `checksum(lineNo, text)` in the large majority of cases. The test accumulates the observed collision count across all runs, logs every collision (line, positions, both codes), computes the collision rate from its own runs, and asserts that rate is at or below a threshold calibrated from observed data. The rate is never hard-coded as a claimed value.
**Validates: Requirements 9.4**

### Property 4: Conformance — code shape

For all generated lines, `plugin.checksum(lineNo, text)` returns a string of exactly `codeLength` characters, every one of which is a member of `plugin.codeAlphabet`.
**Validates: Requirements 2.2, 2.5, 9.5, 9.6**

### Property 5: Conformance — listing round trip

For all generated `lineNo` and `mvpText` whose formatted `` `${lineNo} ${text} ${code}` `` is a valid Listing_Layout line (text with no leading, trailing, or doubled whitespace; `code` a valid code), `plugin.parseListingLine` of that formatted line yields a `ListingLine` with equal `lineNo`, `text`, and `code`.
**Validates: Requirements 2.3, 2.7, 5.2, 9.5, 9.6**

### Property 6: Conformance — tokenize equals crunch

For all `mvpText`, `plugin.tokenize(text)` is byte-for-byte equal to the Core_Package `crunch(text)`.
**Validates: Requirements 2.4, 9.5, 9.6**

### Property 7: Conformance — determinism and purity

For all generated lines, two successive calls to `plugin.checksum(lineNo, text)` return equal strings and leave the input arguments unchanged.
**Validates: Requirements 2.6, 9.5, 9.6**

## Error Handling

- **ChecksumInputError** (`checksum`): thrown for a line number outside 0–63999 (`kind: 'line-number-range'`, with `lineNo`) or a non-MVP_Charset character (`kind: 'charset'`, with `offset` and `codePoint` of the first offender); no code is returned (Req 2.8). This mirrors `@revenant/core`'s `CharsetError` shape so callers handle both alike.
- **parseListingLine** returns `null` for an unparseable line (delegated to core, Req 2.3); it does not throw for ordinary rejection.
- **Oracle_Harness**: `runOracle` throws with the emulator log on timeout or failure and always terminates the emulator process (Req 8.5); callers gate on `oracleAvailable()` and report skipped (not failed) when the loader or `x64sc` is absent (Req 8.6). The `+logcolorize` flag is always passed to avoid the VICE 3.10 crash (Req 8.7).
- **Stop_Rule**: acquisition failure (Req 6.5) and persistent oracle disagreement (Req 11.2) are not swallowed; they halt the feature at an explicit task gate and ask the human (Req 11). No fallback dialect is generated without approval.

All error objects are plain data carriers with no I/O, keeping `checksum` pure and safe to call from property tests and the repair loop's hot path.

## Testing Strategy

Tooling: Vitest (non-watch) and `fast-check`, dev dependencies of both `@revenant/dialects` and `@revenant/oracle`. The oracle-agreement test lives in the Dialect_Package test tree and imports `@revenant/oracle` as a dev dependency so the dialect's runtime package stays emulator-free.

**Why PBT applies.** `checksum` is a pure function over a large input space with universal properties (agreement with an external oracle, invariance under outside-quote spacing, sensitivity to transposition) and the plugin contract has universal invariants (code shape, round trips, tokenizer equality, determinism). These are exactly the cases property-based testing covers best. The emulator-driven oracle is the one expensive part; it is batched, time-bounded, and skip-aware, and it is used as the comparison oracle inside Property 1 rather than being property-tested itself.

**Property-based tests** — one `fast-check` test each, in its own file:

- `packages/dialects/compute-c64-proofreader-2/test/properties/p01-oracle-agreement.test.ts` — Property 1. `describe.skipIf(!oracleAvailable())`; batches lines into one session; run count sized to the budget.
- `.../test/properties/p02-space-rule.test.ts` — Property 2.
- `.../test/properties/p03-transposition.test.ts` — Property 3; logs collisions and computes the rate.
- `.../test/properties/p04-conformance-code-shape.test.ts` — Property 4.
- `.../test/properties/p05-conformance-listing-roundtrip.test.ts` — Property 5.
- `.../test/properties/p06-conformance-tokenize-crunch.test.ts` — Property 6.
- `.../test/properties/p07-conformance-determinism.test.ts` — Property 7.

Properties 4–7 run through the generic `runConformanceSuite(plugin, codeLength)` so a future dialect re-uses them by instantiating the suite with its own plugin.

**Unit (example) tests:**

- Plugin shape: `id === 'compute-c64-proofreader-2'`, `emulatorProfile === 'c64'`, `codeAlphabet` non-empty, `confusionSets` contains the starter mappings of Req 4.2 (Req 2.1, 4).
- Listing layout: `parseListingLine` of a hand-written layout line returns the expected `lineNo`, `text`, `code`; the trailing token is the code (Req 5.2).
- Checksum errors: a line number of −1 or 64000 throws `line-number-range`; a lowercase or control character throws `charset` with the right offset and code point (Req 2.8).
- Hand-checked checksum examples: a small set of lines whose expected codes are **copied from recorded Oracle runs**, each with a provenance comment naming the run; no invented codes (Req 9.7).
- Oracle smoke: with the oracle available, `runOracle` returns a two-letter code for one known line; skipped otherwise (Req 8).

**Hand-computed examples provenance.** The expected values in the checksum example tests and in `docs/algorithm.md` come from Oracle runs recorded during the Algorithm_Study, never from a guess (Req 9.7, 3.9).

**Save hook.** `.kiro/hooks/checksum-oracle.json` is a v1 hook: `trigger` a file-save event, `matcher` a regex matching `packages/dialects/.*checksum` files, `action` a command that runs the oracle-agreement, space-rule, and transposition tests (e.g. a Vitest invocation filtered to those files). The command is chosen so the oracle-agreement test skips when the emulator or loader is absent, so the hook never blocks on a machine without VICE (Req 10).

**Legal checks.** A verification task runs `git check-ignore -v local/proofreader.bas`, `git status --porcelain` (nothing under `local/`), and `git log --all` name scans to confirm no Local_Only_Artifact is tracked (Req 12). Tests embed only Revenant's own generated BASIC, never Proofreader listing text (Req 12.4).

### Algorithm_Study plan (resolving the Unknown_Facts)

The study disassembles the installed routine from emulator memory (monitor `d`/`m` reads of the 167-byte routine the loader pokes in) and resolves each Unknown_Fact against observed codes, recording hypotheses and outcomes in `docs/algorithm.md` and `docs/decisions.md`:

- (a) **Line-number digits as text** — hypothesis: the digits are _not_ re-scanned as text (the line number only seeds the total). Test: compare codes for the same text at line numbers whose low/high bytes differ, and for texts that do or do not repeat the digits.
- (b) **Position base and skipped spaces** — hypotheses: position is 1-based and counts only non-ignored characters (spaces outside quotes do not advance it). Test: compare codes for texts differing only by outside-quote spacing (must be equal, Property 2) and by a single transposition (position-sensitive, Property 3).
- (c) **Overflow/modulus** — hypothesis: a plain 16-bit running total with wraparound. Test: long high-value texts whose products exceed 16 bits.
- (d) **Byte→letters mapping and alphabet** — hypothesis: the XORed byte splits into two 4-bit nibbles, each mapped to a letter (yielding a 16-letter Code_Alphabet); the exact base letter is read from the disassembly's output routine. Test: enumerate codes across many inputs and confirm the observed alphabet and the nibble split; set `CODE_ALPHABET` from the confirmed set.
- (e) **Magazine code column** — does not constrain the Listing_Layout; recorded as noted only.

If the disassembly and the oracle disagree with a hypothesis, the resolved behaviour (the oracle's) wins and `checksum` is implemented to match it. If no implementation can be made to agree within the Stop_Rule budget, the feature stops and asks the human (Req 11.2).

### VERIFY items (confirmed during implementation, recorded in `docs/decisions.md`)

1. **Loader installation method** — `-autostart` of a core-assembled temp `.prg` vs typing via `-keybuf`; confirm `PROOFREADER ACTIVE` appears and the NEW self-erase completes before test lines are typed.
2. **Screen-code read location** — the exact top-left cells holding the reverse-video code and how to detect that the code has refreshed for the current line.
3. **Unknown_Facts (a)–(d)** — resolved values and the Code_Alphabet, from the disassembly plus oracle runs.
4. **Hook command** — the exact Vitest invocation (file filter and skip behaviour) that runs the three tests and skips the oracle test cleanly when the emulator is absent.
5. **Hook trigger name** — the file-save trigger in the installed Kiro version (the v1 schema names it `PostFileSave`; confirm it is accepted).
6. **x64sc driver reuse** — whether the vendored `tools/oracle/src/x64sc.ts` can later be replaced by `packages/emulator-bridge` (spec 05) without changing the oracle's public functions.
