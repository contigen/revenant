# Implementation Plan: checksum-engine

## Overview

Convert the `checksum-engine` design into incremental coding steps in TypeScript. Build the `@revenant/dialects` workspace package and the `@revenant/oracle` harness, obtain and run the genuine Proofreader, study its algorithm clean-room, implement the checksum to match the oracle, and verify everything with `fast-check` property tests plus example tests whose expected codes come from recorded oracle runs. Each property test lives in its own `test/properties/pNN-*.test.ts` file, starts with a `// Feature: checksum-engine, Property N: <statement>` comment, and names the requirement clauses it validates.

Two hard gates follow the handoff stop rule (G1): one after Proofreader acquisition and one after the oracle-agreement attempt. If the Proofreader cannot be obtained or the checksum cannot be made to agree with the oracle within roughly six hours of effort, work stops and the human is asked before any fallback dialect is built.

Legal hygiene is enforced throughout: `local/proofreader.bas`, any disassembly, the machine-language binary, emulator dumps, and ROMs stay under `local/` or a temp directory and are never committed; committed docs and data contain only the developer's own words.

Environment (from `docs/decisions.md`): `x64sc` and `petcat` are in `~/.local/bin`; VICE 3.10 needs `+logcolorize` when stdout is not a TTY.

## Tasks

- [x] 1. Scaffold the `@revenant/dialects` package
  - [x] 1.1 Create the package skeleton
    - `packages/dialects/package.json`: name `@revenant/dialects`, `"private": true`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, dependency `@revenant/core` (workspace), dev dependencies `vitest`, `fast-check`, `@types/node`, `typescript`; scripts `test` (`vitest run`) and `typecheck` (`tsc --noEmit`)
    - `packages/dialects/tsconfig.json` extending `../../tsconfig.base.json` with `strict: true` and `types: ["node"]`, including `src/**/*.ts` and `test/**/*.ts`
    - `packages/dialects/vitest.config.ts`: node environment, no watch, include `**/test/**/*.test.ts` under the package
    - `packages/dialects/src/index.ts`: placeholder barrel (`export {}`) to be filled in task 7.2
    - `packages/dialects/test/smoke.test.ts`: one trivial test importing `fast-check` and `@revenant/core` to prove wiring
    - Rely on the existing `packages/*` workspace glob; do not add a deeper glob
    - _Requirements: 1.1, 1.2, 1.3, 1.6_
  - [x] 1.2 Create the confusion-sets data file
    - `packages/dialects/compute-c64-proofreader-2/confusion-sets.ts` exporting `CONFUSION_SETS: Record<string, string[]>` with at least the starter mappings (`0`→`O,D,Q`; `1`→`I,l,|,7`; `5`→`S`; `8`→`B`; `2`→`Z`; `6`→`G`; `,`→`.,;`; `:`→`;`; `"`→`'`)
    - Data only; embed no Proofreader listing text
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 12.5_
  - [ ]\* 1.3 Write the confusion-sets example test
    - `packages/dialects/compute-c64-proofreader-2/test/confusion-sets.test.ts`: assert the starter keys exist with the specified members and that every value is a string array
    - _Requirements: 4.2_

- [x] 2. Scaffold the `@revenant/oracle` harness package
  - [x] 2.1 Create the package skeleton
    - `tools/oracle/package.json`: name `@revenant/oracle`, `"private": true`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, dependency `@revenant/core` (workspace), dev dependencies `vitest`, `@types/node`, `typescript`; scripts `test` and `typecheck`
    - `tools/oracle/tsconfig.json` extending the root base, strict on, `types: ["node"]`
    - `tools/oracle/vitest.config.ts`: node environment, no watch
    - `tools/oracle/src/index.ts`: placeholder barrel to be filled in task 5.1
    - Rely on the existing `tools/*` workspace glob
    - _Requirements: 8.1, 1.4, 1.5_
  - [x] 2.2 Vendor a trimmed x64sc driver
    - `tools/oracle/src/x64sc.ts`: adapt `packages/core/test/helpers/x64sc.ts` to the oracle's needs — `findX64sc()`, `toKeybuf()`, `screenCodeToText()`, `decodeScreen()`, the remote-monitor client, and a session runner — keeping `+logcolorize` when stdout is not a TTY and a hard per-session wall-clock timeout that always terminates the emulator
    - Note in a file comment that this duplicates the core helper pending `packages/emulator-bridge` (spec 05); record the duplication in `docs/decisions.md`
    - _Requirements: 8.5, 8.7, 8.8_

- [x] 3. Obtain and install the Proofreader (agent task)
  - Fetch the article page and transcribe the Proofreader loader BASIC listing into `local/proofreader.bas`
  - Before writing it, confirm `git check-ignore -v local/proofreader.bas` reports it ignored; never stage or commit it or any other local-only artifact
  - Run the loader in `x64sc` on the Commodore 64 path (ignore the 128/VIC-20/Plus4/16 branches and the loader's own old-format checksums); correct transcription errors until it prints `PROOFREADER ACTIVE` and installs the ML routine
  - Record the run (what was fixed, that `PROOFREADER ACTIVE` appeared) in `docs/decisions.md`
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.6, 12.1, 12.2_

- [x] 4. Stop-rule gate #1 — Proofreader obtainable
  - If the article page cannot be fetched or parsed, or the loader cannot be made to print `PROOFREADER ACTIVE` after fixing transcription errors, STOP and ask the human; do not fabricate a loader or a checksum and do not build a fallback dialect
  - Proceed only when `local/proofreader.bas` installs the Proofreader successfully
  - _Requirements: 6.5, 11.1, 11.3, 11.4_

- [x] 5. Implement the oracle harness
  - [x] 5.1 Implement `oracleAvailable()` and `runOracle(lines)`
    - `tools/oracle/src/oracle.ts`: `oracleAvailable()` true only when `x64sc` is on PATH and `local/proofreader.bas` exists; `runOracle(lines)` boots headless `x64sc`, installs and runs the Proofreader (assemble the loader to a temp `.prg` with core's `crunch`/`assemblePrg` and `-autostart`, or type via `-keybuf` — VERIFY), waits for `PROOFREADER ACTIVE`, then types each line and reads its two-letter code from the reverse-video cells in screen RAM, batching many lines per session; throw (never hang) on failure and always kill the emulator
    - Re-export the public functions from `tools/oracle/src/index.ts`
    - Record the loader-install method and the screen-read location in `docs/decisions.md`
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8_
  - [ ]\* 5.2 Write the oracle smoke test
    - `tools/oracle/test/oracle.smoke.test.ts`: `describe.skipIf(!oracleAvailable())`; run one known line through `runOracle` and assert a two-letter code over the expected alphabet is returned; report skipped when `x64sc` or the loader is absent
    - _Requirements: 8.6, 9.2_

- [x] 6. Clean-room algorithm study (agent task)
  - Disassemble the installed Proofreader routine from emulator memory with the x64sc monitor and own 6502 knowledge, keeping the disassembly and any binary only under `local/` or a temp directory
  - Resolve each Unknown_Fact (a)–(e) from Requirement 3.8 against the oracle, recording the hypotheses from the design's Algorithm_Study plan and the observed resolutions; capture a set of recorded oracle example codes for later use as test provenance
  - Write the recovered algorithm in own words to `docs/algorithm.md` (behaviour only — no pasted ML code, DATA statements, or listing text); set the resolved Code_Alphabet
  - Update `.kiro/steering/dialect-compute-c64.md` if it exists, otherwise create it, with the algorithm summary; record decisions in `docs/decisions.md`
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 3.8, 12.5_

- [x] 7. Implement the checksum and the dialect plugin
  - [x] 7.1 Implement `checksum.ts`
    - `packages/dialects/compute-c64-proofreader-2/checksum.ts`: export `CODE_LENGTH = 2`, `CODE_ALPHABET` (the alphabet resolved in task 6), `ChecksumInputError` (`kind` `'line-number-range' | 'charset'`, with `lineNo`/`offset`/`codePoint`), and `checksum(lineNo, text)`
    - Implement the recovered algorithm: seed a 16-bit total from the line number's low/high bytes, scan typed text accumulating value×position, ignore spaces outside quotes and count them inside quotes, XOR the two bytes, and map the result to `CODE_LENGTH` characters over `CODE_ALPHABET`, using the resolutions from `docs/algorithm.md`
    - Validate inputs: throw `line-number-range` for a line number outside 0–63999 and `charset` with the first offending offset/code point for a non-MVP_Charset character
    - _Requirements: 2.2, 2.5, 2.6, 2.8, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_
  - [x] 7.2 Wire the dialect plugin and the barrel
    - `packages/dialects/compute-c64-proofreader-2/index.ts`: export `computeC64Proofreader2: DialectPlugin` with `id` `compute-c64-proofreader-2`, `codeAlphabet` `CODE_ALPHABET`, `confusionSets` `CONFUSION_SETS`, `parseListingLine` delegating to core's `parseListingLine(raw, CODE_ALPHABET, CODE_LENGTH)`, `checksum`, `tokenize` delegating to `crunch`, and `emulatorProfile: 'c64'`
    - Replace the `packages/dialects/src/index.ts` placeholder with a barrel re-exporting `computeC64Proofreader2`
    - _Requirements: 1.7, 2.1, 2.3, 2.4, 5.1, 5.2, 5.3, 5.4_
  - [ ]\* 7.3 Write plugin, listing-layout and error example tests
    - `packages/dialects/compute-c64-proofreader-2/test/plugin.test.ts`: assert `id`, `emulatorProfile`, non-empty `codeAlphabet`; a hand-written Listing_Layout line parses to the expected `lineNo`/`text`/`code` with the trailing token as the code; a line number of −1 and 64000 throw `line-number-range`; a lowercase/control character throws `charset` with the right offset and code point
    - _Requirements: 2.1, 2.8, 5.2_
  - [ ]\* 7.4 Write hand-checked checksum example tests
    - `packages/dialects/compute-c64-proofreader-2/test/checksum.examples.test.ts`: a small set of lines whose expected codes are copied from the recorded oracle runs of task 6, each with a provenance comment naming its run; invent no codes; embed no listing text
    - _Requirements: 9.7, 12.4_

- [x] 8. Build the generic conformance suite and its property tests
  - [x] 8.1 Implement the conformance suite
    - `packages/dialects/test/conformance.ts`: export `runConformanceSuite(plugin, codeLength)` that registers the conformance properties below against any `DialectPlugin`
    - _Requirements: 9.5_
  - [x] 8.2 Write the code-shape property
    - `packages/dialects/compute-c64-proofreader-2/test/properties/p04-conformance-code-shape.test.ts`
    - **Property 4: Conformance — code shape**
    - **Validates: Requirements 2.2, 2.5, 9.5, 9.6**
  - [x] 8.3 Write the listing round-trip property
    - `packages/dialects/compute-c64-proofreader-2/test/properties/p05-conformance-listing-roundtrip.test.ts`
    - **Property 5: Conformance — listing round trip**
    - **Validates: Requirements 2.3, 2.7, 5.2, 9.5, 9.6**
  - [x] 8.4 Write the tokenize-equals-crunch property
    - `packages/dialects/compute-c64-proofreader-2/test/properties/p06-conformance-tokenize-crunch.test.ts`
    - **Property 6: Conformance — tokenize equals crunch**
    - **Validates: Requirements 2.4, 9.5, 9.6**
  - [x] 8.5 Write the determinism/purity property
    - `packages/dialects/compute-c64-proofreader-2/test/properties/p07-conformance-determinism.test.ts`
    - **Property 7: Conformance — determinism and purity**
    - **Validates: Requirements 2.6, 9.5, 9.6**

- [x] 9. Write the space-rule and transposition properties
  - [x] 9.1 Write the space-rule property
    - `packages/dialects/compute-c64-proofreader-2/test/properties/p02-space-rule.test.ts`
    - **Property 2: Space rule** — outside-quote spacing never changes the code; inside-quote space count changes it per the resolved algorithm, stated precisely
    - **Validates: Requirements 3.4, 3.5, 9.3**
  - [x] 9.2 Write the transposition property
    - `packages/dialects/compute-c64-proofreader-2/test/properties/p03-transposition.test.ts`
    - **Property 3: Transposition sensitivity** — swap adjacent different characters; accumulate and log every collision; compute the collision rate from the runs and assert it is at or below a threshold calibrated from observed data; never hard-code a fabricated rate
    - **Validates: Requirements 9.4**

- [x] 10. Write the oracle-agreement property
  - [x] 10.1 Write the oracle-agreement property test
    - `packages/dialects/compute-c64-proofreader-2/test/properties/p01-oracle-agreement.test.ts`: `describe.skipIf(!oracleAvailable())`; generate lines, batch them into one `runOracle` session, and assert `checksum(lineNo, text)` equals each Oracle_Code; size the generated-case count to fit the session time budget; report skipped when the oracle is unavailable
    - **Property 1: Oracle agreement**
    - **Validates: Requirements 9.1, 9.2, 3.1, 3.2, 3.3, 3.6, 3.7, 3.8, 3.9**

- [x] 11. Stop-rule gate #2 — checksum agrees with the oracle
  - Run the oracle-agreement property on this machine; if the checksum cannot be made to agree with the oracle within roughly six hours of effort, STOP and report the state to the human; do not build the fallback "Revenant-Check" dialect without explicit human approval
  - Proceed only when the oracle-agreement property passes (or is cleanly skipped because the emulator is absent, with agreement confirmed on a machine that has it)
  - _Requirements: 11.2, 11.3, 11.4, 9.1_

- [-] 12. Checkpoint: dialect, oracle and properties
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test` and `pnpm typecheck` from the root; both must exit 0, with oracle-dependent tests skipping cleanly when the emulator or loader is absent
  - Commit with `git add packages/dialects tools/oracle docs/decisions.md docs/algorithm.md .kiro/steering .kiro/specs/checksum-engine` and message `feat(dialects): compute-c64-proofreader-2 checksum, oracle harness and property tests`

- [~] 13. Add the save hook
  - Create `.kiro/hooks/checksum-oracle.json` in the v1 schema: a file-save trigger (`PostFileSave`), a `matcher` regex matching saved files under `packages/dialects/` whose name begins with `checksum`, and a command action that runs the oracle-agreement, space-rule and transposition tests (a Vitest invocation filtered to `p01`, `p02`, `p03`); choose the command so the oracle-agreement test skips when the emulator or loader is absent rather than failing
  - VERIFY the trigger name and matcher against the installed Kiro hooks schema
  - _Requirements: 10.1, 10.2, 10.3, 10.4_

- [~] 14. Verify legal and provenance hygiene
  - Run `git check-ignore -v local/proofreader.bas` (must report it ignored), `git status --porcelain` (nothing under `local/`), and a `git log --all` name scan confirming no local-only artifact is tracked
  - Confirm `docs/algorithm.md`, the steering file, the confusion-sets data file, and all tests contain only Revenant's own words and generated BASIC, with no pasted listing text
  - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5_

- [~] 15. Append the evidence-log entry and confirm workspace wiring
  - Append an entry to `docs/kiro-log.md` using the template `## <date> — <phase/task>` with the bullets Kiro feature used / What I asked / What Kiro produced / What went wrong or surprised me / Evidence, written from real results only
  - Confirm `pnpm test` and `pnpm typecheck` from the root include `@revenant/dialects` and `@revenant/oracle`
  - _Requirements: 13.1, 13.2, 13.4_

- [~] 16. Final verification, commit and push
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test` and `pnpm typecheck` from the root; both must exit 0
  - Re-run the legal checks of task 14 and confirm nothing under `local/` is staged
  - Commit with `git add .kiro/hooks docs/kiro-log.md packages/dialects tools/oracle .kiro/specs/checksum-engine` and message `test(dialects): oracle agreement, space, transposition and conformance; save hook and evidence`, then `git push origin HEAD` (never force)
  - _Requirements: 13.3, 13.4, 10.1_

## Notes

- Property-test sub-tasks (tasks 8.2–8.5, 9.1, 9.2, 10.1) are required (no `*`) because the property evidence is a project deliverable; each lives in its own `test/properties/pNN-*.test.ts` file tagged `Feature: checksum-engine, Property N: <statement>`.
- Sub-tasks marked `*` are optional example/smoke tests (1.3, 5.2, 7.3, 7.4); the properties plus the hand-checked examples carry the core verification.
- Tasks 3 and 6 are agent tasks that produce files (the git-ignored loader, `docs/algorithm.md`, steering, decisions) and run the emulator to obtain the oracle; they are not application end-to-end tests.
- The two stop-rule gates (tasks 4 and 11) are explicit halts per handoff G1. The fallback "Revenant-Check" dialect is built only after human approval and is not created by these tasks.
- Legal: `local/proofreader.bas`, any disassembly, the ML binary, emulator dumps and ROMs are never committed; committed docs and data hold only the developer's own words.
- Commits happen at tasks 12 and 16; task 16 pushes.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1"] },
    { "id": 1, "tasks": ["1.2", "2.2"] },
    { "id": 2, "tasks": ["1.3", "3"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5.1"] },
    { "id": 5, "tasks": ["5.2", "6"] },
    { "id": 6, "tasks": ["7.1"] },
    { "id": 7, "tasks": ["7.2"] },
    { "id": 8, "tasks": ["7.3", "7.4", "8.1", "9.1", "9.2", "10.1"] },
    { "id": 9, "tasks": ["8.2", "8.3", "8.4", "8.5"] },
    { "id": 10, "tasks": ["11"] },
    { "id": 11, "tasks": ["12"] },
    { "id": 12, "tasks": ["13", "14", "15"] },
    { "id": 13, "tasks": ["16"] }
  ]
}
```
