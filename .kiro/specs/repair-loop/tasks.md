# Implementation Plan: repair-loop

## Overview

Convert the `repair-loop` design into incremental TypeScript coding steps. Add the optional `LinearChecksum` hook to `@revenant/core` and its `compute-c64-proofreader-2` implementation plus the `O`↔`D`/`O`↔`Q` confusion pairs in `@revenant/dialects` (both additive). Scaffold the pure `@revenant/repair` package, then build it bottom-up: split/normalise, the level-by-level search with the incremental fast path, line and page assembly with the order pass and statuses, the selection and boot-failure functions, and the seeded synthetic noise injector. Finish with the integration and perf tests, docs, a checkpoint commit per stage, and a single push attempt.

The engine is pure (Req 1.4): no `node:` imports, no clock, no random source, so it runs in the browser. The dialect is injected as a `DialectPlugin` (R1); only tests import `@revenant/dialects`. The later `ocr-adapters` spec consumes `repairPage`/`repairLine` and the exported types, so the public API in `src/index.ts` is a fixed contract (Req 2).

Property tests use `fast-check`, at least 100 runs, one property per `packages/repair/test/properties/pNN-*.test.ts` file headed `// Feature: repair-loop, Property N: <statement>` and a `**Validates: Requirements X.Y**` line; they are required (no `*`) because the property evidence is a project deliverable. Example, integration and perf tests are marked optional (`*`). Each test file stays under 10 listing-shaped lines and reads larger inputs from `corpus/truth.json` or builds them in memory, so `pnpm guard:listings` stays clean.

Environment (from `docs/decisions.md`): Node 24.2.0, pnpm 10.34.9; everything here runs without `x64sc`, `petcat` or `local/`. Legal: the engine, tests and docs hold only the project's own `corpus/` files and generated text; no magazine or Proofreader material.

## Tasks

- [x] 1. Add the LinearChecksum hook to core and the dialect
  - [x] 1.1 Add the `LinearChecksum` type and the optional plugin member in `@revenant/core`
    - `packages/core/src/types.ts`: add the `LinearChecksum` interface (`modulus`, `structural`, `analyse(lineNo, text) => { total, weights }`, `codeOf(total) => string`) and an optional `linearChecksum?: LinearChecksum` member on `DialectPlugin`
    - `packages/core/src/index.ts`: export the `LinearChecksum` type (explicit `.ts` path)
    - Confirm `pnpm --filter @revenant/core test typecheck` still passes (additive, optional member)
    - _Requirements: 8.1_
  - [x] 1.2 Implement `linearChecksum` for `compute-c64-proofreader-2`
    - Add `packages/dialects/compute-c64-proofreader-2/linear.ts`: a `LinearChecksum` with `modulus` 65536, `structural` = space and `"`, `analyse` returning the base total and one weight (1-based counted position, 0 for a skipped outside-quote space) per UTF-16 code unit, and `codeOf` applying the XOR fold and `CODE_ALPHABET` letters; reuse the scan logic of `checksum.ts` without changing `checksum`
    - Wire `linearChecksum` into the `computeC64Proofreader2` plugin in `index.ts`
    - _Requirements: 8.2, 8.7_
  - [x] 1.3 Write the linear-checksum agreement property
    - `packages/dialects/compute-c64-proofreader-2/test/properties/p08-linear-checksum.test.ts`
    - **Property 11: Linear checksum agrees with the checksum**
    - **Validates: Requirements 8.2, 8.3, 8.4**
  - [x] 1.4 Add the `O`/`D` and `O`/`Q` confusion pairs
    - `packages/dialects/compute-c64-proofreader-2/confusion-sets.ts`: add `D` and `Q` to the set for `O` and `O` to the sets for `D` and `Q`, keeping the map symmetric and frozen; change no other dialect file for tuning
    - Update `packages/dialects/compute-c64-proofreader-2/test/confusion-sets.test.ts` only as the symmetry/membership assertions require
    - _Requirements: 15.1, 15.3_
  - [ ]\* 1.5 Write the linear-checksum example test
    - `packages/dialects/compute-c64-proofreader-2/test/linear.examples.test.ts`: the worked `10 PRINT "HI"` → `JF` and the wraparound example from `docs/algorithm.md` via `analyse`/`codeOf`; a single non-structural delta equals a full recompute
    - _Requirements: 8.3, 8.4_

- [x] 2. Scaffold the `@revenant/repair` package
  - [x] 2.1 Create the package skeleton
    - `packages/repair/package.json`: name `@revenant/repair`, private, `"type": "module"`, `exports` `"."` → `./src/index.ts`, dependency `@revenant/core` (workspace), dev dependencies `@revenant/dialects` (workspace), `vitest`, `fast-check`, `@types/node`, `typescript`; scripts `test` (`vitest run`) and `typecheck` (`tsc --noEmit`)
    - `packages/repair/tsconfig.json` extending `../../tsconfig.base.json` with `strict`, `types: ["node"]`, `allowImportingTsExtensions`, `erasableSyntaxOnly`; include `src/**/*.ts`, `test/**/*.ts`, `vitest.config.ts`
    - `packages/repair/vitest.config.ts`: a `unit` project (`test/**/*.test.ts`, exclude `test/perf/**`) and a `perf` project (`test/perf/**/*.test.ts`, `sequence.groupOrder` after unit, `fileParallelism: false`), node environment, no watch
    - `packages/repair/src/index.ts`: placeholder barrel (`export {}`), filled in task 8.1
    - Rely on the existing `packages/*` glob; leave `pnpm-workspace.yaml` unchanged
    - _Requirements: 1.1, 1.2, 1.3, 1.5_
  - [ ]\* 2.2 Write a wiring smoke test
    - `packages/repair/test/smoke.test.ts`: import `fast-check`, `@revenant/core` and `@revenant/dialects` to prove the package resolves; assert no `node:` import is reachable from `src/` (a source scan) to guard Req 1.4
    - _Requirements: 1.4, 1.5_

- [x] 3. Implement split and normalisation
  - [x] 3.1 Implement `split.ts`
    - `packages/repair/src/split.ts`: export `RawLine`, `Position`, `PositionKind`, `Reading`, `SplitResult`, `SplitFailure`, `RepairInputError`, `codeLength(dialect)`, `splitRawLine(raw, dialect)`, `formatRawLine(line)`
    - Build the Normalised_Text (whitespace → single space, `a`–`z` → uppercase, keep raw indices), trim, split into line-number/text/code runs, compute each position's allowed set and sorted de-duplicated alternatives from the confusion-set entries of the raw and normalised characters; detect dead line-number/code tokens (`split`) and forced charset text positions (`charset`); validate `confidence` length and range (Req 3.1, 3.2)
    - _Requirements: 3.1, 3.2, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 5.1, 5.2, 5.3, 5.5_
  - [x] 3.2 Write the split round-trip property
    - `packages/repair/test/properties/p09-split-roundtrip.test.ts`
    - **Property 9: Split round trip**
    - **Validates: Requirements 4.1, 4.2, 4.8**
  - [ ]\* 3.3 Write split example and edge tests
    - `packages/repair/test/split.test.ts`: `l0`/`IO`/`S0` line numbers, `8F` → code positions over `BF`, too-few-tokens, wrong code length and dead-token `split` failures, a forced `charset` position, `formatRawLine` with and without text, and `RepairInputError` for a mismatched/out-of-range confidence array
    - _Requirements: 3.1, 3.2, 4.3, 4.4, 4.5, 4.6, 4.7_
  - [ ]\* 3.4 Add the shared arbitraries
    - `packages/repair/test/arbitraries.ts`: `truthfulLine` (lineNo/text/code with `lintOk` text), `confusedLine` (apply `e` confusion edits), `optionSets` (small page option sets), reusing `safeLine`-style generators from `packages/core/test/arbitraries.ts`
    - _Requirements: 14.9_

- [x] 4. Implement the candidate search
  - [x] 4.1 Implement `search.ts`
    - `packages/repair/src/search.ts`: export `Change`, `SearchCandidate`, `SearchStats`, `SearchResult`, `searchLine(reading, dialect, maxEdits, maxCandidates)`
    - Enumerate assignments by edit count (forced positions always changing), form candidate lineNo/text/code, reject leading-zero/over-range line numbers and leading-digit text, evaluate the checksum (incremental delta via `dialect.linearChecksum` when present and the change is non-structural, full `analyse`/`checksum` otherwise), keep survivors that match and pass `lintOk`, count `lintRejected`; complete the best level then best+1 (≤ `maxEdits`); stop and mark `capped` when evaluations reach `maxCandidates`; record `evaluations`, `completeLevel`, `bestLevel`, `capped`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 8.4, 8.5, 8.6_
  - [x] 4.2 Write the cap-honoured property
    - `packages/repair/test/properties/p06-cap-honoured.test.ts`
    - **Property 6: Cap honoured**
    - **Validates: Requirements 6.5, 6.6, 14.6**
  - [x] 4.3 Write the minimal-repair / brute-force property
    - `packages/repair/test/properties/p02-minimal-repair.test.ts` (brute-force with `dialect.checksum`; compare with and without `linearChecksum`)
    - **Property 2: Minimal repair and brute-force agreement**
    - **Validates: Requirements 6.1, 6.2, 6.3, 8.3, 8.6, 14.2**
  - [ ]\* 4.4 Write search example tests
    - `packages/repair/test/search.test.ts`: a 0-edit match, a single-edit repair, a no-match line, a capped line with a tiny `maxCandidates`, and a line where a checksum match fails lint (`lintRejected` > 0)
    - _Requirements: 6.5, 6.7_

- [x] 5. Implement line and page assembly
  - [x] 5.1 Implement `repair.ts`
    - `packages/repair/src/repair.ts`: export `RepairOptions`, `DEFAULT_MAX_EDITS`, `DEFAULT_MAX_CANDIDATES`, `MAX_EDITS_LIMIT`, `Resolution`, `CandidateOrigin`, `RepairCandidate`, `ConfidenceNote`, `UnresolvedReason`, `LineRepair`, `PageOrdering`, `PageRepair`, `RepairOptionsError`, `repairLine`, `repairPage`
    - Validate options (Req 3.3–3.5); build `RepairCandidate`s from survivors (`origin: 'search'`, `likelihood` per Req 7.2); rank by edits, likelihood, then lineNo/text/code; build the `ConfidenceNote` (`codeSpace`, `expectedChanceMatches`); implement `pagePass` (greedy strictly-increasing SDR feasibility per candidate, `conflict` with first blocking index); set statuses for auto/pinned/reopened lines (Req 9.4–9.7)
    - _Requirements: 2.1, 2.3, 2.7, 3.3, 3.4, 3.5, 7.1, 7.2, 7.3, 7.4, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_
  - [x] 5.2 Write the soundness property
    - `packages/repair/test/properties/p01-soundness.test.ts`
    - **Property 1: Search soundness**
    - **Validates: Requirements 6.3, 6.4, 7.1, 9.6, 14.1**
  - [x] 5.3 Write the identity property
    - `packages/repair/test/properties/p03-identity.test.ts`
    - **Property 3: Identity**
    - **Validates: Requirements 4.8, 6.1, 9.6, 14.3**
  - [x] 5.4 Write the recovery property
    - `packages/repair/test/properties/p04-recovery.test.ts`
    - **Property 4: Recovery under confusion noise**
    - **Validates: Requirements 6.1, 6.3, 14.4**
  - [x] 5.5 Write the determinism / order-independence property
    - `packages/repair/test/properties/p05-determinism.test.ts` (repair twice; shuffle confusion-set key/member order)
    - **Property 5: Determinism and order independence**
    - **Validates: Requirements 5.5, 6.8, 14.5**
  - [x] 5.6 Write the page-ordering-filter property
    - `packages/repair/test/properties/p07-page-ordering.test.ts` (brute-force strictly-increasing SDR over small option sets)
    - **Property 7: Page ordering filter**
    - **Validates: Requirements 9.2, 9.3, 14.7**
  - [ ]\* 5.7 Write line/page example tests
    - `packages/repair/test/repair.test.ts`: an `AMBIGUOUS` line (two lowest-edit live candidates), an `ordered-out` line, a `conflict` page, the confidence-threshold path removing certain positions, and `repairPage` preserving input order and plain-data shape (`structuredClone`)
    - _Requirements: 2.6, 2.7, 5.4, 7.3, 9.3, 9.7_

- [x] 6. Checkpoint: engine core complete
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root; all exit 0
  - Commit with `git add packages/core packages/dialects packages/repair .kiro/specs/repair-loop` and message `feat(repair): linear checksum hook, split and checksum-guided search`

- [x] 7. Implement selection and boot-failure reopen
  - [x] 7.1 Implement `select.ts`
    - `packages/repair/src/select.ts`: export `chooseCandidate`, `editLine`, `excludeLine`, `exportable`, `EditOutcome`, `RepairSelectionError`
    - Return fresh `PageRepair` values; `chooseCandidate` pins a candidate (resolution `chosen`, clears reopened) and recomputes; `editLine` validates and adds a `manual` candidate (Levenshtein `edits`, resolution `edited`) or returns an `EditOutcome` reason; `excludeLine` sets `excluded` and clears the choice; `exportable` per Req 10.7
    - _Requirements: 2.5, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_
  - [x] 7.2 Implement `boot.ts`
    - `packages/repair/src/boot.ts`: export `BootFailure`, `parseBootFailure(screen)`, `reopenFromBootFailure(page, failure, dialect)`
    - Parse the last `?<NAME>  ERROR IN <n>` (collapse internal name spaces); reopen the matching non-excluded line, add neighbouring `DATA` lines (via `dialect.tokenize` and the `DATA` token byte) and, for `OUT OF DATA`, every edited `DATA` line; demote and clear each target, set `reopened`, recompute; return `{ page, reopened }`
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8_
  - [x] 7.3 Write the reopen-correctness property
    - `packages/repair/test/properties/p08-reopen.test.ts`
    - **Property 8: Reopen correctness**
    - **Validates: Requirements 11.3, 11.4, 11.6, 14.8**
  - [ ]\* 7.4 Write selection and boot example tests
    - `packages/repair/test/select.test.ts` and `packages/repair/test/boot.test.ts`: every `EditOutcome` reason; the `RepairSelectionError` index cases; `exportable` true/false; `excludeLine` then re-include; `parseBootFailure` on `SYNTAX`, `OUT OF DATA`, `UNDEF'D STATEMENT`, a multi-error screen (last wins) and a no-match screen; `reopenFromBootFailure` DATA-neighbour and `OUT OF DATA` targeting and the no-match empty-list case
    - _Requirements: 10.2, 10.5, 10.7, 11.1, 11.2, 11.5, 11.8_

- [x] 8. Wire the barrel and the noise injector
  - [x] 8.1 Fill the engine barrel
    - `packages/repair/src/index.ts`: re-export the public functions, constants, error classes and types of `split.ts`, `search.ts`, `repair.ts`, `select.ts`, `boot.ts` and `noise.ts`, each with an explicit `.ts` path (the fixed `ocr-adapters` contract)
    - _Requirements: 2.1, 2.2, 2.3, 2.4_
  - [x] 8.2 Implement `noise.ts`
    - `packages/repair/src/noise.ts`: export `NoiseProfile`, `InjectedLine`, `injectNoise(truth, seed, profile?, dialect?)`; use a pure seeded PRNG (no `Math.random`); format each line as the Typesetter row, apply ≤ `maxSubstitutions` confusion-set substitutions, lowercase and extra-space noise at the profile rates, and synthetic confidence from the fixed ranges when enabled; label `synthetic`
    - _Requirements: 12.1, 12.2, 12.3, 12.4_
  - [x] 8.3 Write the noise-injector determinism property
    - `packages/repair/test/properties/p10-noise-determinism.test.ts`
    - **Property 10: Noise injector determinism**
    - **Validates: Requirements 12.2, 12.4**

- [x] 9. Checkpoint: full API complete
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root; all exit 0
  - Commit with `git add packages/repair .kiro/specs/repair-loop` and message `feat(repair): selection, boot reopen, noise injector and public API`

- [x] 10. Integration and performance tests
  - [x]\* 10.1 Write the synthetic corpus recovery integration test
    - `packages/repair/test/integration/corpus-recovery.test.ts`: read `corpus/truth.json`, run `injectNoise` for 20 fixed seeds with and without synthetic confidence, `repairPage` each, print the five recovery counts labelled synthetic and explicitly not a G1 result; assert the counts sum to the line count and every candidate meets the Survivor conditions; assert no recovery rate
    - Record the printed counts, seeds, profile and command in `docs/decisions.md`
    - _Requirements: 12.5, 12.6, 12.7_
  - [x]\* 10.2 Write the page performance test
    - `packages/repair/test/perf/page.perf.test.ts` (Perf_Project): repair the noisy 32-line corpus page with default options from a fixed seed within 3,000 ms; record the measured time, seed and command in `docs/decisions.md`
    - _Requirements: 13.1, 13.2, 13.3_

- [x] 11. Update steering, algorithm and evidence docs
  - [x] 11.1 Update `structure.md`, `algorithm.md` and record decisions
    - `.kiro/steering/structure.md`: list `packages/repair` as `(exists)` with a one-line description
    - `docs/algorithm.md`: add a section describing the incremental (delta) checksum form in the project's own words
    - `docs/decisions.md`: record the package placement, the `LinearChecksum` hook, the search/status rules and defaults, the `O`/`D` and `O`/`Q` confusion pairs with their effect on the confusion-set tests, and (from task 10) the synthetic integration counts and the perf time, each with date, decision, reason and evidence
    - _Requirements: 1.6, 8.7, 15.2, 16.2_
  - [x] 11.2 Append the evidence-log entry
    - `docs/kiro-log.md`: append one entry with the template bullets (Kiro feature used / What I asked / What Kiro produced / What went wrong or surprised me / Evidence), written from real results only
    - _Requirements: 16.3_

- [x] 12. Final verification, commit and push
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root; all exit 0
  - Commit with `git add docs .kiro/steering .kiro/specs/repair-loop` and message `docs(repair): algorithm delta form, structure, decisions and evidence log`
  - Attempt `git push origin HEAD` once (never force); if it is blocked or does not finish, append the unpushed commit hashes to the push list in `docs/HUMAN_TODO.md` and do not retry
  - _Requirements: 16.4, 16.5, 16.6_

## Notes

- Property-test sub-tasks (1.3, 3.2, 4.2, 4.3, 5.2, 5.3, 5.4, 5.5, 5.6, 7.3, 8.3) are required (no `*`): the property evidence is a project deliverable. Each lives in its own `pNN-*.test.ts` file tagged `Feature: repair-loop, Property N: <statement>` with a `**Validates: Requirements X.Y**` line. Property 11 lives in the dialects package (where the `LinearChecksum` lives); Properties 1–10 live in `packages/repair/test/properties/`.
- Sub-tasks marked `*` are optional example, integration and perf tests (1.5, 2.2, 3.3, 3.4, 4.4, 5.7, 7.4, 10.1, 10.2). The integration and perf tests are optional because they report synthetic numbers and timings, not a correctness gate.
- Tasks 1.1 and 1.4 touch `@revenant/core` and `@revenant/dialects`; both are additive (an optional member, symmetric map entries) and the existing suites guard them.
- `@revenant/repair` imports no `node:` module and reads no clock or random source (Req 1.4), so it runs in the browser; the seeded PRNG in `noise.ts` replaces `Math.random`.
- The dialect is injected as a `DialectPlugin`; only tests import `@revenant/dialects`. The public barrel (task 8.1) is the fixed contract the `ocr-adapters` spec builds against.
- Commits happen at tasks 6, 9 and 12; task 12 pushes. If the push is blocked (as in earlier specs), task 12 records the unpushed hashes in `docs/HUMAN_TODO.md` and the run ends.
- Legal: the engine, tests and docs hold only the project's own `corpus/` files and generated text; no magazine or Proofreader material, and `parseBootFailure`/`reopenFromBootFailure` are tested as pure functions over screen strings with no emulator.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.4", "2.1"] },
    { "id": 2, "tasks": ["1.3", "1.5", "2.2", "3.1"] },
    { "id": 3, "tasks": ["3.2", "3.3", "3.4", "4.1"] },
    { "id": 4, "tasks": ["4.2", "4.3", "4.4", "5.1"] },
    { "id": 5, "tasks": ["5.2", "5.3", "5.4", "5.5", "5.6", "5.7"] },
    { "id": 6, "tasks": ["6"] },
    { "id": 7, "tasks": ["7.1", "7.2", "8.2"] },
    { "id": 8, "tasks": ["7.3", "7.4", "8.1", "8.3"] },
    { "id": 9, "tasks": ["9"] },
    { "id": 10, "tasks": ["10.1", "10.2"] },
    { "id": 11, "tasks": ["11.1", "11.2"] },
    { "id": 12, "tasks": ["12"] }
  ]
}
```
