# Implementation Plan: typesetter-corpus

## Overview

Convert the `typesetter-corpus` design into incremental TypeScript coding steps. Build the pure `@revenant/typesetter` engine (parse/print, validate, layout, HTML, PDF, truth), add the `DIALECTS`/`findDialect` registry to `@revenant/dialects`, make the workspace runnable under Node's type stripping, then add the `typeset` command (`apps/typesetter`) and the `pnpm revenant` dispatcher (`apps/cli`). Author `corpus/game.bas`, generate and commit the corpus page, truth and PDF with the command, and verify it against the checksum, the oracle, petcat and a headless x64sc boot. Finish with the human to-do list and a single hard stop (H2) for the printed-page photos.

Property tests use `fast-check`, at least 100 runs, one property per `test/properties/pNN-*.test.ts` file headed `// Feature: typesetter-corpus, Property N: <statement>` and a `**Validates: Requirements X.Y**` line; they are required (no `*`) because the property evidence is a project deliverable. Example, integration and smoke tests are marked optional (`*`). Tests that need `x64sc`, `petcat` or `local/proofreader.bas` use `describe.skipIf` and skip cleanly, so CI passes without VICE.

Environment (from `docs/decisions.md`): Node 24.2.0, pnpm 10.34.9; `x64sc` and `petcat` on PATH in `~/.local/bin`, absent in CI. Legal: `corpus/` holds only our own program and the files generated from it; no magazine or Proofreader text in the corpus, tests or docs; the Proofreader is reached only through the oracle's git-ignored `local/proofreader.bas`.

## Tasks

- [x] 1. Make the workspace runnable under Node type stripping
  - [x] 1.1 Add explicit `.ts` extensions to core and dialects imports
    - In every `src/` file of `@revenant/core` and `@revenant/dialects` (including `packages/dialects/compute-c64-proofreader-2/*.ts`), add the `.ts` extension to each relative import and re-export specifier (for example `from './tokens'` → `from './tokens.ts'`)
    - Do not change package `exports`, test files or any non-relative specifier
    - Confirm `pnpm --filter @revenant/core test typecheck` and `pnpm --filter @revenant/dialects test typecheck` still pass, and that `node --disable-warning=ExperimentalWarning --input-type=module -e "import('@revenant/dialects').then(m=>console.log(Object.keys(m)))"` loads without `ERR_MODULE_NOT_FOUND`
    - _Requirements: 2.2, 2.3, 2.5_
  - [x] 1.2 Add the dialect registry
    - In `packages/dialects/src/index.ts` export `DIALECTS: readonly DialectPlugin[]` (containing `computeC64Proofreader2`) and `findDialect(id)` returning the matching plugin or `undefined`
    - _Requirements: 3.1, 3.2, 3.3_
  - [ ]\* 1.3 Write the registry example test
    - `packages/dialects/compute-c64-proofreader-2/test/registry.test.ts`: `findDialect` hit and miss, and no duplicate ids across `DIALECTS`
    - _Requirements: 3.1, 3.2, 3.3_

- [x] 2. Scaffold the `@revenant/typesetter` engine package
  - [x] 2.1 Create the package skeleton
    - `packages/typesetter/package.json`: name `@revenant/typesetter`, private, `"type": "module"`, `exports` `"."` → `./src/index.ts`, dependencies `@revenant/core` (workspace), `@revenant/dialects` (workspace), `pdf-lib`; dev dependencies `vitest`, `fast-check`, `pdfjs-dist`, `parse5`, `@types/node`, `typescript`; scripts `test` (`vitest run`) and `typecheck` (`tsc --noEmit`)
    - `packages/typesetter/tsconfig.json` extending `../../tsconfig.base.json` with `strict`, `types: ["node"]`, `allowImportingTsExtensions`, `erasableSyntaxOnly`; include `src/**/*.ts`, `test/**/*.ts`, `vitest.config.ts`
    - `packages/typesetter/vitest.config.ts`: node environment, no watch, include `test/**/*.test.ts`
    - `packages/typesetter/src/index.ts`: placeholder barrel (`export {}`), filled in task 6.1
    - Rely on the existing `packages/*` glob; leave `pnpm-workspace.yaml` unchanged
    - _Requirements: 1.1, 1.4, 1.6_
  - [ ]\* 2.2 Write a wiring smoke test
    - `packages/typesetter/test/smoke.test.ts`: import `fast-check`, `@revenant/core` and `@revenant/dialects` to prove the package resolves
    - _Requirements: 1.5_

- [x] 3. Implement the program parser, printer and validator
  - [x] 3.1 Implement `program.ts`
    - `packages/typesetter/src/program.ts`: export `ProgramLine`, `TypesetInputError` (with `kind`, `sourceLine`, optional `lineNo`/`column`/`codePoint`), `TypesetInputErrorKind`, `TYPED_LIMIT = 79`, `parseProgram(source)`, `isListingCanonical(text)` (via `detokenize(crunch(text)) === text`), `typedLine(line)`, `formatProgram(lines)`
    - Validate each line in the fixed order of Req 4.11, throwing at the first offender; decode bytes as Latin-1 at the caller (the command), so `parseProgram` takes a string
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 5.1_
  - [x] 3.2 Write the program parse/format identity property
    - `packages/typesetter/test/properties/p01-program-roundtrip.test.ts`
    - **Property 1: Program parse/format identity**
    - **Validates: Requirements 4.1, 5.2**
  - [x] 3.3 Write the line-terminator property
    - `packages/typesetter/test/properties/p02-terminators.test.ts`
    - **Property 2: Line terminators do not change the parse**
    - **Validates: Requirements 4.2, 5.3**
  - [ ]\* 3.4 Write parser example and edge tests
    - `packages/typesetter/test/program.test.ts`: one example per `TypesetInputError` kind asserting `kind`, `sourceLine` and (for `charset`) `column`/`codePoint`; a two-defect line showing the fixed order (Req 4.11); CRLF and final-terminator inputs; a Latin-1 byte above `$7E`
    - _Requirements: 4.2, 4.11, 4.12, 11.12_
  - [ ]\* 3.5 Add the shared arbitraries
    - `packages/typesetter/test/arbitraries.ts`: `progText`, `programLines`, `title`, `defect`; reuse the `safeLine` style from `packages/core/test/arbitraries.ts`
    - _Requirements: 15.3_

- [x] 4. Implement the page layout
  - [x] 4.1 Implement `layout.ts`
    - `packages/typesetter/src/layout.ts`: export `PROGRAM_COLUMN = 79`, `CODE_GAP = 6`, `ROWS_PER_PAGE = 40`, `Row`, `Page`, `PageLayout`, `TypesetOptionsError`, `layout(lines, dialect, codeLength, title)` and `pageText(layout)`
    - Validate the title (Req 6.7) and header fit (Req 6.8); compute each Row's code with `dialect.checksum`; paginate at 40; self-check every Row line with `dialect.parseListingLine` and throw on disagreement (Req 6.9)
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9_
  - [x] 4.2 Write the pagination invariant property
    - `packages/typesetter/test/properties/p03-pagination.test.ts`
    - **Property 3: Pagination invariant**
    - **Validates: Requirements 6.2**
  - [x] 4.3 Write the typeset round-trip property
    - `packages/typesetter/test/properties/p04-typeset-roundtrip.test.ts`
    - **Property 4: Typeset round trip (layout Page_Text)**
    - **Validates: Requirements 6.1, 6.3, 6.4, 6.9, 15.1**
  - [ ]\* 4.4 Write layout example tests
    - `packages/typesetter/test/layout.test.ts`: title-error cases, an over-wide dialect id, and a Row whose Code_Gap is exactly six spaces
    - _Requirements: 6.6, 6.7, 6.8_

- [x] 5. Implement the HTML, PDF and truth renderers
  - [x] 5.1 Implement `html.ts`
    - `packages/typesetter/src/html.ts`: `renderHtml(layout)` returns a complete, self-contained UTF-8 document; one section per page; each Row has `data-cell="prog"` (a `white-space: pre` span) and `data-cell="code"` spans; furniture lines carry `data-cell="header"`/`"footer"`; escape `& < > "`; print CSS for A4 with a page break after every section but the last; no script, font, image or external URL
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 9.3_
  - [x] 5.2 Write the HTML round-trip property
    - `packages/typesetter/test/properties/p05-html-roundtrip.test.ts` (parse with `parse5`)
    - **Property 5: HTML round trip**
    - **Validates: Requirements 7.2, 7.3, 7.5**
  - [x] 5.3 Implement `pdf.ts`
    - `packages/typesetter/src/pdf.ts`: `renderPdf(layout)` builds the PDF with `pdf-lib` using `PDFDocument.create({ updateMetadata: false })`, cleared info fields, `StandardFonts.Courier`, one A4 page per layout page, two text runs per Row at the Program_Column and Code_Column x offsets, and returns `save({ useObjectStreams: false })`
    - _Requirements: 8.1, 8.2, 8.3, 9.1, 9.2_
  - [x] 5.4 Write the PDF round-trip property
    - `packages/typesetter/test/properties/p06-pdf-roundtrip.test.ts` (extract with `pdfjs-dist`; silence the `standardFontDataUrl` warning; compare the left run trimmed to the Typed_Line)
    - **Property 6: PDF round trip**
    - **Validates: Requirements 8.3, 8.4**
  - [x] 5.5 Implement `truth.ts`
    - `packages/typesetter/src/truth.ts`: `TruthFile`, `buildTruth(layout, sourceBaseName, sourceSha256)` and `renderTruth(truth)` with fixed key order, two-space indent and a final LF
    - _Requirements: 10.1, 10.2, 10.3_
  - [x] 5.6 Write the determinism property
    - `packages/typesetter/test/properties/p07-determinism.test.ts` (render HTML, PDF and truth twice with the clock advanced between renders)
    - **Property 7: Deterministic rendering**
    - **Validates: Requirements 9.1**
  - [x] 5.7 Write the truth JSON round-trip property
    - `packages/typesetter/test/properties/p08-truth-roundtrip.test.ts`
    - **Property 8: Truth JSON round trip**
    - **Validates: Requirements 10.4**
  - [ ]\* 5.8 Write renderer example tests
    - `packages/typesetter/test/renderers.test.ts`: a complete HTML document with one section per page and no external resource; HTML escaping of `& < > "`; the PDF has `BaseFont /Courier`, `WinAnsiEncoding`, no `FontFile`, and no `CreationDate`/`Producer`/`/ID`; one A4 page per layout page; the truth JSON shape, provenance fields, key order, indent and final LF; HTML and truth hold no absolute path, user or host name
    - _Requirements: 7.1, 7.4, 8.1, 8.2, 9.2, 9.3, 10.1, 10.2, 10.3_

- [x] 6. Wire the engine barrel and extend the licence report
  - [x] 6.1 Fill the engine barrel
    - `packages/typesetter/src/index.ts`: re-export the public functions and types of `program.ts`, `layout.ts`, `html.ts`, `pdf.ts` and `truth.ts`, each with an explicit `.ts` path
    - _Requirements: 1.1, 2.2_
  - [x] 6.2 Extend the licence report to runtime dependencies
    - `tools/license-report/report.mjs`: read each manifest's `dependencies` as well as `devDependencies`; regenerate the table in `docs/licenses.md`; confirm `pdf-lib` MIT, `@pdf-lib/standard-fonts` MIT, `@pdf-lib/upng` MIT, `pako` MIT/Zlib, `tslib` 0BSD, `pdfjs-dist` Apache-2.0 and `parse5` MIT
    - _Requirements: 1.9, 8.5_

- [-] 7. Checkpoint: engine complete
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root; all exit 0
  - Commit with `git add packages/typesetter packages/core packages/dialects tools/license-report docs/licenses.md .kiro/specs/typesetter-corpus` and message `feat(typesetter): program model, layout, HTML/PDF/truth renderers and dialect registry`

- [ ] 8. Implement the typeset command and the dispatcher
  - [~] 8.1 Scaffold `apps/typesetter` and implement the command
    - `apps/typesetter/package.json`: name `@revenant/typesetter-app`, private, `"type": "module"`, `exports` `"./cli"` → `./src/cli/typeset.ts`, `test`/`typecheck` scripts, dependencies `@revenant/typesetter` and `@revenant/dialects`, dev dependencies `vitest`, `fast-check`, `@revenant/oracle` (workspace), `@types/node`, `typescript`; `tsconfig.json` and `vitest.config.ts` as in task 2.1
    - `apps/typesetter/src/cli/typeset.ts`: export `CliIo` and `runTypeset(io)`; parse arguments over `io.argv` (no external parser), resolve `--dialect` with `findDialect`, read input bytes and decode Latin-1, run `parseProgram`/`layout`/`renderHtml`/`renderPdf` and optional `buildTruth`/`renderTruth`, compute all outputs before writing, then `mkdirp` and `writeFile`; map errors to exit codes 0/1/2/3 and rethrow others; print one line per written file
    - _Requirements: 1.2, 11.4, 11.5, 11.6, 11.7, 11.8, 11.10, 11.11, 11.12_
  - [~] 8.2 Write the validation-rejection property
    - `apps/typesetter/test/properties/p09-validation-rejection.test.ts` (drive `runTypeset` through a recording fake `CliIo`)
    - **Property 9: Validation rejects a defect and writes nothing**
    - **Validates: Requirements 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 11.7, 11.10, 15.2**
  - [~] 8.3 Scaffold `apps/cli` and implement the dispatcher
    - `apps/cli/package.json`: name `@revenant/cli`, private, `"type": "module"`, `test`/`typecheck` scripts, dependency `@revenant/typesetter-app`, dev dependencies `vitest`, `@types/node`, `typescript`; `tsconfig.json` and `vitest.config.ts` as in task 2.1
    - `apps/cli/src/main.ts`: build the real `CliIo` from `node:fs`/`node:process`, map `typeset` → `runTypeset`, read the command from `process.argv[2]`, run it and `process.exit` with its code; unknown/missing command → usage to stderr, exit 2; `--help` → usage to stdout, exit 0; uncaught throw → stderr, exit 4
    - Add the root `revenant` script: `node --disable-warning=ExperimentalWarning apps/cli/src/main.ts`
    - _Requirements: 1.3, 2.1, 2.4, 11.1, 11.2, 11.3, 11.9_
  - [ ]\* 8.4 Write CLI example tests
    - `apps/typesetter/test/typeset.test.ts` and `apps/cli/test/main.test.ts`: dispatch of a known command and its code; no/unknown command → stderr, exit 2; `--help` → stdout, exit 0; a success run through a fake `CliIo` recording writes; bad arguments → exit 2; a throwing `CliIo` → exit 3; an internal error → exit 4; only the named input is read and no stdin is read; a type-stripping load test that runs one `typeset` end to end through a fake `CliIo`
    - _Requirements: 2.4, 11.1, 11.2, 11.3, 11.5, 11.6, 11.8, 11.9, 11.11_

- [~] 9. Checkpoint: CLI complete
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root; all exit 0
  - Commit with `git add apps package.json .kiro/specs/typesetter-corpus` and message `feat(typesetter): typeset command and pnpm revenant dispatcher`

- [ ] 10. Author the corpus program
  - [~] 10.1 Write `corpus/game.bas`
    - A 26–34 line BASIC V2 program the project authors itself: uppercase MVP*Charset only, no control or graphics codes, every line Listing_Canonical (no abbreviations), every Typed_Line ≤ 79, no text starting with a digit or ending with a space, none of `\ ^ * [ ]`
    - Include a title printed with `PRINT`, a `FOR`/`NEXT` loop, an `IF`/`THEN`, a `GOSUB`/`RETURN`, a quoted string with interior spaces, and ≥ 3 `DATA` lines of 8–10 numbers that together hold each of `0`, `1`, `5`, `8` at least 5 times; a number-guessing or short-animation game, ghost/Kiroween theme welcome; shows a title screen quickly and plays for about 10 s
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 16.1, 16.2_
  - [ ]\* 10.2 Write the corpus content test
    - `packages/typesetter/test/corpus.content.test.ts`: read `corpus/game.bas`; assert `parseProgram` succeeds, every line `lintOk`, every Typed*Line ≤ 79, every line Listing_Canonical, the required constructs present, the digit-frequency rule for `0/1/5/8`, and none of `\ ^ * [ ]`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.6_
  - [ ]\* 10.3 Write the petcat parity test for the corpus
    - `packages/core/test/corpus.petcat.test.ts`: `describe.skipIf(findPetcat() === null)`; assert `assemblePrg` of the crunched corpus lines equals petcat's PRG for the corpus in petcat case, reusing `packages/core/test/helpers/petcat.ts`; skip with a reason when petcat is absent
    - _Requirements: 13.7_

- [ ] 11. Generate and check the corpus artifacts
  - [~] 11.1 Add the corpus generation script and generate the artifacts
    - Add the root `corpus:typeset` script that runs `revenant typeset corpus/game.bas --dialect compute-c64-proofreader-2 --out corpus --name page --truth corpus/truth.json --title <corpus title>`
    - Run it to write `corpus/page.html`, `corpus/page.pdf` and `corpus/truth.json`
    - _Requirements: 13.1_
  - [~] 11.2 Write the corpus checksum and freshness test
    - `packages/typesetter/test/corpus.artifacts.test.ts`: assert every `corpus/truth.json` code equals `computeC64Proofreader2.checksum(lineNo, text)`, the truth lines equal the parsed `corpus/game.bas`, and regenerating HTML/PDF/truth in memory is byte-identical to the committed files
    - _Requirements: 13.2, 13.3_
  - [ ]\* 11.3 Write the oracle corpus test
    - `packages/typesetter/test/corpus.oracle.test.ts`: `describe.skipIf(!oracleAvailable())`; run every truth line through `runOracle` and assert each code matches; skip with a reason when the oracle is unavailable; when run with the oracle available, record the date, lines checked, lines agreed and the command in `docs/decisions.md`
    - _Requirements: 13.4, 13.5, 13.6_

- [ ] 12. Write the boot smoke test
  - [ ]\* 12.1 Boot the corpus program in headless x64sc
    - `apps/typesetter/test/boot.smoke.test.ts`: `describe.skipIf(findX64sc() === null)`; build the PRG from `corpus/game.bas` with core's `crunch`/`assemblePrg`, `installBasicProgram`, type `RUN`, read `$A0`–`$A2`, assert the title text appears within 600 jiffies and no screen row has `ERROR`, type three inputs and assert no `ERROR`; always close the emulator; use `X64scSession`/`findX64sc` re-exported from `@revenant/oracle`; skip with a reason when x64sc is absent
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6_

- [~] 13. Checkpoint: corpus generated and verified
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root; all exit 0, with oracle/petcat/x64sc tests skipping cleanly when their tool is absent
  - Confirm `git status --porcelain` lists nothing under `local/`
  - Commit with `git add corpus package.json docs/decisions.md .kiro/specs/typesetter-corpus` and message `feat(corpus): author game.bas and generate verified page, PDF and truth`

- [ ] 14. Update steering, licence and evidence docs
  - [~] 14.1 Update `structure.md` and record decisions
    - `.kiro/steering/structure.md`: tag `packages/typesetter`, `apps/typesetter`, `apps/cli` and `corpus/` as `(exists)`, note that `apps/typesetter` holds only the CLI command until the `apps` spec, and add `corpus/photos/` as `(planned)`
    - `docs/decisions.md`: record the package split, the dispatcher location, the type-stripping import change, the layout geometry, the `pdf-lib`/`pdfjs-dist` checks and the oracle corpus result (date, decision, reason, evidence)
    - _Requirements: 1.8, 18.2_
  - [~] 14.2 Append the evidence-log entry
    - `docs/kiro-log.md`: append one entry with the template bullets (Kiro feature used / What I asked / What Kiro produced / What went wrong or surprised me / Evidence), written from real results only
    - _Requirements: 18.1_

- [~] 15. Write the human to-do list
  - `docs/HUMAN_TODO.md`: H2 (print `corpus/page.pdf` on A4 at 100 %, photograph into `corpus/photos/` as `straight.jpg`, `skewed.jpg` ~10°, `dim.jpg`, each ≤ ~3 MB JPEG, then commit); H3 (category by 3 Dec 2026); H4 (public YouTube demo < 3 min, no third-party trademarks or copyrighted music); H5 (blog post mentioning Kiroween 2026); H6 (social post starting `#KiroweenHackathon26`); H7 (Devpost by 3 Dec 2026); H8 (Kiro credits); and the pending items: push the unpushed local commits (list each hash, including this feature's if its push failed), confirm both `.kiro/hooks/` hooks fire in a fresh Kiro session, and add the `KIRO_API_KEY` repository secret for the CI `kiro-review` job
  - _Requirements: 17.1, 17.2, 17.3_

- [~] 16. Final verification, commit and push
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm guard:listings` from the root; all exit 0
  - Confirm `git status --porcelain` lists nothing under `local/`
  - Commit with `git add docs .kiro/steering .kiro/specs/typesetter-corpus` and message `docs(typesetter): structure, decisions, evidence log and human to-do`
  - Run `git push origin HEAD` (never force); if the push is blocked or does not finish, append the unpushed commit hashes to `docs/HUMAN_TODO.md`
  - _Requirements: 16.4, 18.1, 18.2, 18.3, 18.4_

- [~] 17. Stop for H2 photos
  - This is the H2_Gate: after `corpus/page.pdf` is committed and the push is attempted, STOP and ask the human to print `corpus/page.pdf` and take the three photos named in `docs/HUMAN_TODO.md` into `corpus/photos/`, then commit them
  - Run no further task in this feature past this gate
  - _Requirements: 17.4, 18.4_

## Notes

- Property-test sub-tasks (3.2, 3.3, 4.2, 4.3, 5.2, 5.4, 5.6, 5.7, 8.2) are required (no `*`): the property evidence is a project deliverable. Each lives in its own `test/properties/pNN-*.test.ts` file tagged `Feature: typesetter-corpus, Property N: <statement>`.
- Sub-tasks marked `*` are optional example, integration and smoke tests (1.3, 2.2, 3.4, 3.5, 4.4, 5.8, 8.4, 10.2, 10.3, 11.3, 12.1). The oracle, petcat and boot tests are optional because they depend on tools absent from CI and skip cleanly there.
- Task 1.1 touches the `src/` import lines of `@revenant/core` and `@revenant/dialects`; it changes no behaviour and the existing suites guard it (Req 2.5).
- The corpus artifacts (task 11.1) are generated by the committed CLI, never hand-written; a freshness test (11.2) regenerates them in memory and compares bytes.
- Commits happen at tasks 7, 9, 13 and 16; task 16 pushes. If the push is blocked (as happened in earlier specs), task 16 records the unpushed hashes in `docs/HUMAN_TODO.md` and the run proceeds to the H2_Gate.
- Task 17 is the single human stop (H2). No application end-to-end run, deployment, video, blog or submission is a coding task; those live only in `docs/HUMAN_TODO.md`.
- Legal: `corpus/` holds only our own program and its generated artifacts; tests embed no Proofreader or magazine text and reach the Proofreader only through the oracle's git-ignored `local/proofreader.bas`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1"] },
    { "id": 2, "tasks": ["1.3", "2.2", "3.1"] },
    { "id": 3, "tasks": ["3.5"] },
    { "id": 4, "tasks": ["3.2", "3.3", "3.4", "4.1"] },
    { "id": 5, "tasks": ["4.2", "4.3", "4.4", "5.1", "5.3", "5.5"] },
    { "id": 6, "tasks": ["5.2", "5.4", "5.6", "5.7", "5.8", "6.1", "6.2"] },
    { "id": 7, "tasks": ["7"] },
    { "id": 8, "tasks": ["8.1", "8.3"] },
    { "id": 9, "tasks": ["8.2", "8.4"] },
    { "id": 10, "tasks": ["9"] },
    { "id": 11, "tasks": ["10.1"] },
    { "id": 12, "tasks": ["10.2", "10.3", "11.1"] },
    { "id": 13, "tasks": ["11.2", "11.3", "12.1"] },
    { "id": 14, "tasks": ["13"] },
    { "id": 15, "tasks": ["14.1", "14.2", "15"] },
    { "id": 16, "tasks": ["16"] },
    { "id": 17, "tasks": ["17"] }
  ]
}
```
