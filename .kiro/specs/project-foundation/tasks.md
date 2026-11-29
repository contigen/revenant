# Implementation Plan: project-foundation

## Overview

Finish Phase 0.1 in this order: steering files, workspace lint, the perf-isolation fix, the listing guard (pure scanner with property tests, then the CLI), its wiring (Kiro hook, git hook, CI), and the docs (licences, Kiro log, decisions). One commit at the end, then push. The listing guard is the only code with logic; its property tests are required (no `*`) because PBT evidence is a project deliverable, and its unit tests are required because the request asks for them. Each property test file starts with `// Feature: project-foundation, Property N: <statement>` and names the requirement clauses it validates.

Environment: Node 24.2.0, pnpm 10.34.9, TypeScript 7.0.2 in `@revenant/core`. `petcat` and `x64sc` are on PATH in `~/.local/bin` on this machine and absent in CI. Decisions_Log entries follow the existing format in `docs/decisions.md` (date, decision, reason, evidence). Never add a `.kiro` pattern to `.gitignore`.

## Tasks

- [x] 1. Write the steering files and record the verified format
  - [x] 1.1 Create `.kiro/steering/product.md`, `tech.md` and `structure.md`
    - Each starts with Front_Matter `---` / `inclusion: always` / `---` on the first lines
    - `product.md`: pitch, audience (retro-computing hobbyists, archivists, educators), App A Photo-to-Playable and App B Typesetter over one engine (assumption A2), demo flow from photo to running program, honest limits (dialect plugins only, COMPUTE!'s Gazette C64 from February 1986 first; poor photos defeat OCR; a checksum detects but does not uniquely repair; users bring their own magazine; not mass-market)
    - `tech.md`: every item of Req 1.3, including the TypeScript 7 / 6.0.x split (assumption A3), Node 24, pnpm 10.34.9, ESM, no network calls by default, and that `petcat`/`x64sc` tests skip when absent
    - `structure.md`: layout tree with `(exists)` / `(planned)` tags for each entry of Req 1.4 plus `tools/license-report`; `packages/dialects/<id>/` rule (assumption A1); `corpus/` own listing only; `local/` git-ignored; the opt-in command `git config core.hooksPath .githooks`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_
  - [x] 1.2 Create `.kiro/steering/legal.md` and `testing.md`
    - `legal.md`: Front_Matter `inclusion: always`; the rules of Req 2.2 as a numbered list, each with a one-line reason; a closing line that the listing guard is a backstop for these rules, not a permission
    - `testing.md`: Front_Matter `inclusion: fileMatch` with `fileMatchPattern: ["**/*.test.ts", "**/vitest.config.ts", "tools/**", "docs/**"]`; the rules of Req 2.4, naming `packages/core/test/properties/p22-petcat-parity.test.ts` as the reference for `describe.skipIf` with a reason, and the Perf_Project as the only home for timing assertions
    - _Requirements: 2.1, 2.2, 2.3, 2.4_
  - [x] 1.3 Create `.kiro/steering/dialect-compute-c64.md`
    - Front_Matter `inclusion: fileMatch` with `fileMatchPattern: ["packages/dialects/**", "tools/oracle/**"]`
    - A KNOWN list with exactly the facts of Req 3.2 and an UNKNOWN list with exactly the open questions of Req 3.3, worded in the project's own words; the evidence rule of Req 3.4; no Proofreader program text, DATA values or disassembly
    - _Requirements: 3.1, 3.2, 3.3, 3.4_
  - [x] 1.4 Record the steering format verification in `docs/decisions.md`
    - Re-read https://kiro.dev/docs/steering/ on the day; record the URL, the read date, the `inclusion` values (`always`, `fileMatch`, `manual`, `auto`), `fileMatchPattern` as string or array, `name` + `description` for `auto`, and the per-file mode table from the design with reasons (no `manual`/`auto` file, and why)
    - If the live docs differ from the design's research notes, follow the docs, adjust the Front_Matter in tasks 1.1–1.3, and say so in the entry
    - Run `git check-ignore -v .kiro`, `git check-ignore -v .kiro/steering` and `git check-ignore -v .kiro/hooks`; each must print nothing
    - _Requirements: 4.1, 4.3_

- [x] 2. Add workspace linting
  - [x] 2.1 Add the lint dependencies, the `lint` script and `eslint.config.mjs`
    - Re-check `npm view typescript-eslint peerDependencies`; if it still excludes TypeScript 7, run `pnpm add -Dw eslint @eslint/js typescript-eslint typescript@~6.0.3`, otherwise omit the root `typescript` and note it for task 7.3
    - Add `"lint": "eslint . --max-warnings 0"` to the root `package.json`, keeping the existing scripts and fields
    - Create `eslint.config.mjs` as in the design: ignores `**/node_modules/**`, `**/dist/**`, `**/coverage/**`, `local/**`; `js.configs.recommended`; non-type-checked `tseslint.configs.recommended`; the commented `no-unused-vars` underscore rule; use `defineConfig` from `eslint/config` if `tseslint.config` is deprecated in the installed version
    - _Requirements: 7.1, 7.2, 7.4_
  - [x] 2.2 Make `pnpm lint` pass on the existing code
    - Run `pnpm lint`; fix each finding with the smallest behaviour-preserving source change, or tune the rule in `eslint.config.mjs` with a comment giving the reason; add `globals` as a root dev dependency only if `.mjs` files need Node globals
    - Run `pnpm test` and `pnpm typecheck` after any source fix; both must exit 0
    - Keep a list of every file changed here for the commit in task 9
    - _Requirements: 7.2, 7.3_

- [x] 3. Isolate the crunch timing check in the perf project
  - [x] 3.1 Move the Crunch_Timing_Check and run perf files one at a time
    - Create `packages/core/test/perf/crunch.perf.test.ts` holding the `describe('crunch performance smoke check')` block from `packages/core/test/tokenize.test.ts`, unchanged (same 80-character line, 10,000 calls, `toBeLessThan(500)`), with the `crunch` import and a header comment on why it lives in the perf project
    - Remove only that block, and any import that only it used, from `tokenize.test.ts`
    - In `packages/core/vitest.config.ts`, add `fileParallelism: false` to the `perf` project with a comment; keep `sequence: { groupOrder: 1 }`
    - Run `pnpm --filter @revenant/core test`; it must exit 0 and its output must list `crunch.perf.test.ts` and `lint.perf.test.ts` after the `unit` files
    - _Requirements: 9.1, 9.2, 9.3, 9.4_

- [x] 4. Build the listing guard
  - [x] 4.1 Scaffold the `tools/listing-guard` package
    - `package.json`: name `@revenant/listing-guard`, `"private": true`, `"type": "module"`, scripts `test` (`vitest run`) and `typecheck` (`tsc --noEmit`), dev dependencies `typescript`, `vitest`, `fast-check`, `@types/node` at the same ranges as `packages/core/package.json`
    - `tsconfig.json`: extends `../../tsconfig.base.json`, `strict: true`, `types: ["node"]`, `allowImportingTsExtensions: true`, includes `src/**/*.ts`, `test/**/*.ts`, `vitest.config.ts`; add `erasableSyntaxOnly: true` if the installed `tsc` accepts it
    - `vitest.config.ts`: node environment, no watch, include `test/**/*.test.ts`
    - Run `pnpm install` from the root and keep the updated `pnpm-lock.yaml`
    - _Requirements: 10.6, 10.7_
  - [x] 4.2 Implement `tools/listing-guard/src/scan.ts`
    - Export `LISTING_THRESHOLD = 10`, `DUMP_THRESHOLD = 16`, `MIN_BYTES_PER_LINE = 8`, `EXEMPT_ROOTS`, an empty `EXCLUSIONS`, each with the reason comment from the design
    - Export `FindingKind`, `Finding`, `isListingLine`, `isByteDumpLine` (comma-run form with every value 0–255, and hex-dump form), `isExemptPath` (normalises `\` and a leading `./`) and `scanText`, all pure, no imports
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_
  - [x] 4.3 Write shared generators and scanner unit tests
    - `tools/listing-guard/test/arbitraries.ts`: `listingLine`, `byteDumpLine` (three forms, 8–16 values 0–255), `ordinaryLine`, `nonExemptPath`, `exemptPath`, as specified in the design
    - `tools/listing-guard/test/scan.test.ts`: the `isListingLine`, `isByteDumpLine` (including the 255/256 boundary and 7-value lines) and `isExemptPath` examples from the design's Testing Strategy; the constant values and empty `EXCLUSIONS`; a sanity test that 2,000 sampled `ordinaryLine` values are neither shape and every `listingLine` is a Listing_Line but not a Byte_Dump_Line
    - _Requirements: 10.1, 10.2, 10.4, 10.5, 10.7_
  - [x] 4.4 Write property test for the listing threshold in `tools/listing-guard/test/properties/p01-listing-threshold.test.ts`
    - **Property 1: Listing finding appears exactly at the threshold, with exact lines**
    - n from 0 to 30 listing lines interleaved with 0–200 ordinary lines; assert presence iff n ≥ 10, exact `count`, `threshold` and `lines`, and a deeply equal second call; `numRuns: 200`
    - **Validates: Requirements 10.1, 10.3, 10.6**
  - [x] 4.5 Write property test for the byte-dump threshold in `tools/listing-guard/test/properties/p02-byte-dump-threshold.test.ts`
    - **Property 2: Byte-dump finding appears exactly at the threshold, with exact lines**
    - m from 0 to 40 dump lines of mixed forms interleaved with 0–200 ordinary lines; assert only the `byte-dump` finding (presence iff m ≥ 16, exact `count`, `threshold`, `lines`) and a deeply equal second call; `numRuns: 200`
    - **Validates: Requirements 10.2, 10.3, 10.6**
  - [x] 4.6 Write property test for ordinary content in `tools/listing-guard/test/properties/p03-ordinary-content.test.ts`
    - **Property 3: Ordinary TypeScript and Markdown are never flagged**
    - 0–300 ordinary lines joined by `\n` or `\r\n`; assert `[]`; `numRuns: 200`
    - **Validates: Requirements 10.3, 10.5**
  - [x] 4.7 Write property test for exempt paths in `tools/listing-guard/test/properties/p04-exempt-paths.test.ts`
    - **Property 4: Exempt paths are never flagged**
    - Exempt paths with `./` and `\` variants and text above both thresholds; assert `[]`; `numRuns: 200`
    - **Validates: Requirements 10.4**
  - [x] 4.8 Implement `tools/listing-guard/src/run.ts` and `src/cli.ts`
    - `run.ts`: `GuardDeps` and `runGuard(argv, deps)` as in the design: modes paths / `--staged` / `--all` / `--hook` (exactly one); `--hook` walks the STDIN JSON for string leaves naming regular files inside the repository and falls back to `git status --porcelain -z` modified and untracked entries; skips missing, non-regular and binary (NUL in the first 8,192 bytes) files; reports findings on stderr with path, kind, count, threshold and at most 5 line numbers, never content, plus a hint naming `.kiro/steering/legal.md`; success line on stdout naming each file and its key path; returns 0, 1 or 2
    - `cli.ts`: real deps from `node:fs`, `execFileSync('git', args)` without a shell, STDIN read to end (empty when `process.stdin.isTTY`), then `process.exit(await runGuard(...))`; relative imports use the `.ts` extension
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7_
  - [x] 4.9 Write CLI unit tests in `tools/listing-guard/test/run.test.ts`
    - Fake `GuardDeps`: each mode selects the expected files; `--hook` with flat, nested and array payloads, a path outside the repository, invalid JSON and empty STDIN (fallback to `git status`), and the success line naming the key path; missing, directory and NUL-containing files skipped; a flagged file gives the stderr line without line content, at most 5 line numbers, and exit 1; no mode, two modes, an unknown flag and a throwing `git` give exit 2
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7_
  - [x] 4.10 Add the `guard:listings` script and scan the repository
    - Add `"guard:listings": "node --disable-warning=ExperimentalWarning tools/listing-guard/src/cli.ts --all"` to the root `package.json`
    - Run `pnpm guard:listings`; it must exit 0. If a tracked file is flagged, stop and report the file, kind and count instead of raising a threshold or adding an exclusion without a documented reason
    - _Requirements: 10.8, 11.8_

- [x] 5. Checkpoint: lint, types, tests and guard
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm guard:listings` from the root; each must exit 0

- [x] 6. Wire the listing guard into Kiro, git and CI
  - [x] 6.1 Create the Kiro hook `.kiro/hooks/listing-guard.json` and check it fires
    - Re-read https://kiro.dev/docs/hooks/ and https://kiro.dev/docs/hooks/types/ on the day; write the file in the Hook_Format with the `PostFileSave` and `PostFileCreate` command hooks from the design, `timeout: 30`, no `matcher`
    - Create the scratch file `guard-hook-check.md` at the repository root with 10 made-up Listing_Line lines (for example `10 PRINT "TEST" AB` … `100 PRINT "TEST" AB`); confirm the hook reports a failure naming the file; save an ordinary file and note the success line's key path; delete the scratch file
    - Add a `docs/decisions.md` entry with the URLs, read date, triggers used, exit-code behaviour, the observed STDIN key that held the path (or that the hook did not fire on this surface, if so), and the scratch-file result
    - _Requirements: 12.1, 12.2, 4.2_
  - [x] 6.2 Create the opt-in git hook `.githooks/pre-commit`
    - The two-line `sh` script from the design running the Guard_CLI with `--staged`; make it executable (`chmod +x`, and `git update-index --chmod=+x .githooks/pre-commit` after staging if the mode is not recorded)
    - Do not run `git config`; the opt-in command goes in `structure.md` (task 1.1) and the decisions entry (task 7.3)
    - _Requirements: 12.4_
  - [x] 6.3 Create `.github/workflows/ci.yml`
    - The `check` job from the design: `on: [push, pull_request]`, `permissions: contents: read`, checkout, `pnpm/action-setup` with no `version` (reads `packageManager`), `actions/setup-node` with `node-version: 24` and `cache: pnpm`, `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm guard:listings`, and the marked comment for later app builds
    - The `kiro-review` job from the design: `pull_request` only, `continue-on-error: true`, secret mapped to `env`, a skip step when empty, `curl -fsSL https://cli.kiro.dev/install | bash`, then `kiro-cli chat --v3 --no-interactive --trust-tools=read_file,grep_search "<read-only review prompt>"`
    - Check each action's README for its current major version and use it; note the versions for task 7.3
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 12.3_

- [x] 7. Write the licence inventory, the Kiro log and the remaining decisions
  - [x] 7.1 Create `tools/license-report/report.mjs` and `docs/licenses.md`
    - `report.mjs`: plain ESM, no dependencies; reads `devDependencies` of the root and of every `package.json` under `packages/*`, `apps/*`, `tools/*`, then each `<declaring dir>/node_modules/<name>/package.json`; prints a Markdown table `| Package | Version | License | Declared in |` sorted by package then declarer; prints `NOT INSTALLED` for a missing entry
    - Run `node tools/license-report/report.mjs` and paste its output into `docs/licenses.md`, with the command and date
    - `docs/licenses.md` also states: own code MIT (root `LICENSE`); emulator licensing is decided by the browser-emulator spike; the VirtualC64 web port is reported as GPL on its project page and must be verified by that spike; if GPL code ships, the repository is relicensed under GPL-3.0; no Commodore ROM or Automatic Proofreader material is distributed (see `.kiro/steering/legal.md`)
    - Run `pnpm lint`; it must exit 0 with the new script
    - _Requirements: 6.1, 6.2, 6.3, 6.4_
  - [x] 7.2 Create `docs/kiro-log.md` with the back-filled `basic-core` entries
    - Purpose paragraph and the five-bullet template, then one Log_Entry per row of the design's back-fill table, dated 2026-11-29, in the order: spec authoring, task execution with PBT, Property 22 petcat counterexample `0 DATA":"END" `, `x64sc` ROM confirmation, `A $=1` lint decision
    - Before writing each entry, open every cited file and run `git cat-file -e <hash>` for every cited commit; write only what those show
    - Property 17 `DATAREM:(`: search `packages/`, `docs/`, `.kiro/specs/` and `git log -p` again; if still nothing, record the entry with `Evidence: none in repository (reported by the developer, not independently verified)`
    - _Requirements: 5.1, 5.2, 5.3, 5.4_
  - [x] 7.3 Add the remaining entries to `docs/decisions.md`
    - typescript-eslint peer range (`npm view` output) and the TypeScript 7 / 6.0.x split, or its absence if task 2.1 found TypeScript 7 supported; any rule tuned in task 2.2 and why
    - Listing guard: thresholds, `MIN_BYTES_PER_LINE`, the calibration counts from the design, the `corpus/` and `local/` exemptions, the empty exclusion list, and the git hook opt-in command `git config core.hooksPath .githooks`
    - Kiro CLI headless: flags, install command, source URL and read date (assumption A7); the action versions used in `ci.yml`; that the `kiro-review` job has not run until a `KIRO_API_KEY` secret is added
    - Perf isolation: the crunch check moved to `test/perf/crunch.perf.test.ts`, `fileParallelism: false` on the perf project, the threshold kept at 500 ms; the flake is recorded as reported by the developer (no log of the failing run is in the repository)
    - _Requirements: 7.4, 8.7, 12.4_

- [x] 8. Append the first `project-foundation` entry to `docs/kiro-log.md`
  - Date it with `date +%F`; Kiro features used: requirements-first spec, steering (always and fileMatch), agent hook, headless CLI job in CI; what went wrong or surprised: the TypeScript 7 / typescript-eslint peer gap, the undocumented hook STDIN field, and anything else observed in tasks 1–7, stated only as observed
  - Evidence: `.kiro/specs/project-foundation/`, `.kiro/steering/`, `.kiro/hooks/listing-guard.json`, `tools/listing-guard/`, `.github/workflows/ci.yml`, and the commit message `chore: steering docs, CI, lint, listing guard hook, kiro log`
  - _Requirements: 5.5, 5.1, 5.3_

- [-] 9. Final verification, commit and push
  - Ensure all tests pass, ask the user if questions arise.
  - Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm guard:listings` from the root; each must exit 0
  - Run `git check-ignore -v .kiro`, `git check-ignore -v .kiro/steering` and `git check-ignore -v .kiro/hooks`; each must print nothing. Run `git status --porcelain` and confirm nothing under `local/` is listed and `guard-hook-check.md` is gone
  - Stage only this spec's paths by name: `git add .kiro/steering .kiro/hooks .kiro/specs/project-foundation .githooks .github/workflows/ci.yml eslint.config.mjs package.json pnpm-lock.yaml tools/listing-guard tools/license-report docs/decisions.md docs/kiro-log.md docs/licenses.md packages/core/test/tokenize.test.ts packages/core/test/perf/crunch.perf.test.ts packages/core/vitest.config.ts`, plus each file changed by lint fixes in task 2.2, named individually
  - Commit with message `chore: steering docs, CI, lint, listing guard hook, kiro log`, then `git push origin HEAD` (never force)
  - _Requirements: 13.1, 13.2, 13.3, 4.3_

## Notes

- Property-test sub-tasks (4.4–4.7) are required because PBT evidence is a project deliverable; the scanner and CLI unit tests (4.3, 4.9) are required because the request asks for unit tests. No sub-task is optional.
- Only the Guard_Scanner has property tests. Steering, docs, lint and CI are verified by running the commands in tasks 2.2, 3.1, 4.10, 5 and 9, and by the first CI run after the push.
- `docs/decisions.md` is written by tasks 1.4, 6.1 and 7.3, `docs/kiro-log.md` by tasks 7.2 and 8, and `pnpm-lock.yaml` by tasks 2.1, 2.2 (only if `globals` is added) and 4.1; the dependency graph keeps the writers of each file in separate waves.
- The single commit happens in task 9. The `kiro-review` CI job stays advisory and unexercised until a `KIRO_API_KEY` repository secret exists.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "2.1", "3.1"] },
    { "id": 1, "tasks": ["1.4", "2.2"] },
    { "id": 2, "tasks": ["4.1"] },
    { "id": 3, "tasks": ["4.2"] },
    { "id": 4, "tasks": ["4.3", "4.8"] },
    { "id": 5, "tasks": ["4.4", "4.5", "4.6", "4.7", "4.9"] },
    { "id": 6, "tasks": ["4.10"] },
    { "id": 7, "tasks": ["5"] },
    { "id": 8, "tasks": ["6.1", "6.2", "6.3", "7.1", "7.2"] },
    { "id": 9, "tasks": ["7.3"] },
    { "id": 10, "tasks": ["8"] },
    { "id": 11, "tasks": ["9"] }
  ]
}
```
