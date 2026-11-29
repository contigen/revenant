# Requirements Document

## Introduction

The `project-foundation` feature finishes Phase 0.1 of Revenant, the Kiroween 2026 project that photographs a printed 1980s BASIC type-in listing, repairs OCR errors using the per-line checksum codes printed beside each line, and runs the recovered program in a browser emulator. The `basic-core` spec (`packages/core`) is complete and pushed. This spec adds the project scaffolding that every later spec relies on, and leaves visible evidence of Kiro use for the hackathon judges:

1. Kiro steering documents under `.kiro/steering/` (product, tech, structure, legal, testing, and the COMPUTE!'s Gazette C64 checksum dialect).
2. A Kiro usage log, `docs/kiro-log.md`, back-filled from real evidence for the `basic-core` spec.
3. A licence inventory, `docs/licenses.md`.
4. Workspace linting with ESLint and typescript-eslint.
5. A GitHub Actions CI workflow, plus a fix for the known timing flake in `packages/core/test/tokenize.test.ts`.
6. A listing guard that blocks printed type-in listings and 6502 byte dumps from being committed outside `corpus/`, wired as a Kiro hook and into CI.

This spec writes no application, OCR, checksum, dialect or emulator code. Its deadline context is the hackathon: target 3 December 2026, hard deadline 4 December 2026, and the spec is sized to be executed in a few hours.

### Assumptions

These resolve ambiguities in the request without asking, as the run is autonomous. Each is recorded so it can be revisited.

- A1. `packages/dialects` will be one workspace package (`@revenant/dialects`), and each dialect lives in its own folder `packages/dialects/<id>/` inside it, so `pnpm-workspace.yaml` needs no new glob. The dialect spec may change this; `structure.md` states it as the current plan.
- A2. App B "Typesetter" is described as the app that renders a BASIC program as a printed type-in listing with per-line checksum codes (used, among other things, to produce the project's own corpus listing). The steering text marks this as the planned scope.
- A3. The installed `typescript` is 7.0.2, which has no JavaScript compiler API, and the current `typescript-eslint` (8.74.0) declares the peer range `typescript >=4.8.4 <6.1.0`. Linting therefore uses a separate root dev dependency on the newest `typescript` 6.0.x, used only by the ESLint parser; package type-checking keeps TypeScript 7. Lint rules are the non-type-aware typescript-eslint set, so no second type-check runs under TypeScript 6.
- A4. The listing guard runs on Node 24's built-in TypeScript type stripping (`node --disable-warning=ExperimentalWarning <file>.ts`), so it needs no build step and no runtime dependency.
- A5. The Kiro hook file-event STDIN payload is documented as carrying "the saved file path and session context", but the field name is not given on the pages read. The guard's hook mode therefore finds the path without depending on one field name, and the observed payload is recorded in `docs/decisions.md`.
- A6. The optional git pre-commit hook is a plain shell script in `.githooks/pre-commit`. Enabling it (`git config core.hooksPath .githooks`) is a manual, documented step for the developer; no task changes git configuration.
- A7. The Kiro CLI headless flags (`kiro-cli chat --v3 --no-interactive --trust-tools=...`, authentication via the `KIRO_API_KEY` environment variable, install via `curl -fsSL https://cli.kiro.dev/install | bash`) were read from https://kiro.dev/docs/cli/headless/ on 2026-11-29. The CI review job is therefore included, gated on the secret and non-blocking.

## Glossary

- **Repository**: The Git repository at the workspace root (`/Users/macbook/Desktop/code/revenant`), a pnpm 10 workspace with `packages/*`, `apps/*` and `tools/*`.
- **Steering_Set**: The Markdown files under `.kiro/steering/` that Kiro loads as persistent project context.
- **Front_Matter**: The YAML block delimited by `---` lines at the very start of a steering file, holding `inclusion` and, for fileMatch files, `fileMatchPattern`, in the format documented at https://kiro.dev/docs/steering/.
- **Decisions_Log**: The file `docs/decisions.md`, whose entries each record a date, decision, reason and evidence.
- **Kiro_Log**: The file `docs/kiro-log.md`, a dated record of how Kiro features were used.
- **Log_Entry**: One section of the Kiro_Log, made of a heading `## <date> — <phase/task>` followed by the bullets `Kiro feature used`, `What I asked / configured`, `What Kiro produced`, `What went wrong or surprised me` and `Evidence: <file path, commit hash, or screenshot path>`, in that order.
- **Licenses_Doc**: The file `docs/licenses.md`.
- **Direct_Dev_Dependency**: A package named in the `devDependencies` of the root `package.json` or of any workspace package's `package.json`.
- **Lint_Setup**: The ESLint flat configuration file at the Repository root, the root `lint` script, and the lint dev dependencies.
- **CI_Workflow**: The GitHub Actions workflow file `.github/workflows/ci.yml`.
- **Crunch_Timing_Check**: The existing test "crunches 10,000 80-character lines in well under a second" in `packages/core/test/tokenize.test.ts`, which asserts that 10,000 `crunch` calls finish in under 500 ms.
- **Perf_Project**: The Vitest project named `perf` in `packages/core/vitest.config.ts`, which runs `test/perf/**/*.test.ts` after every other test file has finished.
- **Listing_Guard**: The tool in `tools/listing-guard` that detects listing-shaped and byte-dump-shaped content in files.
- **Guard_Scanner**: The pure function of the Listing_Guard that classifies one file's path and text.
- **Guard_CLI**: The command-line entry point of the Listing_Guard, which reads files and reports findings.
- **Listing_Line**: A line that, after removing trailing space, tab and CR characters, matches the regular expression `^[ \t]*\d{1,5} .+ [A-Z0-9]{2,3}$`: a line number, program text, and a 2–3 character checksum code, as printed in a type-in listing.
- **Byte_Dump_Line**: A line that contains a run of at least 8 comma-separated integer literals, each written in decimal, `0x` hexadecimal or `$` hexadecimal and each with a value from 0 to 255 (for example a BASIC `DATA` line of machine-code bytes or an array literal of bytes), or a line that begins, after optional leading whitespace and an optional 4-digit hexadecimal address with an optional `>`, `.`, `C:` prefix and optional `:` suffix, with at least 8 whitespace-separated two-digit hexadecimal tokens (a hex dump).
- **Listing_Threshold**: The number 10. A file with at least this many Listing_Line lines is flagged.
- **Dump_Threshold**: The number 16. A file with at least this many Byte_Dump_Line lines is flagged.
- **Exempt_Path**: A Repository-relative path whose first segment is `corpus` or `local`, or a path listed in the Listing_Guard's documented exclusion list.
- **Guard_Hook**: The Kiro agent hook file `.kiro/hooks/listing-guard.json` that runs the Guard_CLI when Kiro saves or creates a file.
- **Hook_Format**: The hook file format documented at https://kiro.dev/docs/hooks/: a JSON object with `"version": "v1"` and a `hooks` array whose entries have `name`, `trigger`, optional `matcher`, `action` (`{ "type": "command", "command": ... }`) and optional `timeout` in seconds.

## Requirements

### Requirement 1: Foundation steering documents

**User Story:** As the developer driving Kiro, I want product, tech and structure steering files with real content, so that every Kiro session starts from the same project facts instead of guesses.

#### Acceptance Criteria

1. THE Steering_Set SHALL contain `product.md`, `tech.md` and `structure.md`, each starting with Front_Matter `inclusion: always`.
2. THE `product.md` steering file SHALL state that Revenant photographs a printed 1980s BASIC type-in listing, repairs OCR errors using the per-line checksum codes, and runs the recovered program in a browser emulator; SHALL name the audience as retro-computing hobbyists, archivists and educators; SHALL describe the two apps, App A Photo-to-Playable and App B Typesetter, as sharing one engine; SHALL describe the demo flow from photograph to running program; and SHALL state the limits honestly, including that Revenant is not a mass-market product and that a checksum code detects errors in a line but does not guarantee a unique repair.
3. THE `tech.md` steering file SHALL state: TypeScript everywhere; pnpm workspaces; Vite with React for the apps; Vitest with fast-check for tests; OCR behind an adapter interface with tesseract.js as the baseline adapter, an optional bring-your-own-key vision adapter that is off by default, and a caching adapter; repair candidates come from a static confusion map and never from an OCR engine's alternatives list; no network calls by default; headless VICE `x64sc` for emulator checks in Node and CI; the in-browser WASM C64 emulator is chosen by a later spike; MCP servers use `@modelcontextprotocol/sdk` with `zod`; and the TypeScript split of assumption A3 (TypeScript 7 for type-checking, TypeScript 6.0.x only for the ESLint parser).
4. THE `structure.md` steering file SHALL list the Repository layout `apps/photo-to-playable`, `apps/typesetter`, `packages/core`, `packages/dialects`, `packages/ocr`, `packages/emulator-bridge`, `packages/emulator-mcp`, `tools/oracle`, `tools/listing-guard`, `corpus/`, `local/`, `docs/`, `crew/`, `.github/workflows/ci.yml` and `.kiro/` (`specs`, `steering`, `hooks`), marking each entry as existing or planned, and SHALL state that a new dialect goes in `packages/dialects/<id>/` per assumption A1.
5. THE `structure.md` steering file SHALL state that `corpus/` holds only the project's own listing and that `local/` holds git-ignored private files.

### Requirement 2: Legal and testing steering documents

**User Story:** As the developer, I want the legal rules and testing rules in steering, so that Kiro never commits copyrighted material and keeps the evidence standards of `basic-core`.

#### Acceptance Criteria

1. THE Steering_Set SHALL contain `legal.md` starting with Front_Matter `inclusion: always`.
2. THE `legal.md` steering file SHALL state these rules: no real magazine content in the Repository; `corpus/` uses only the project's own listing; the real Automatic Proofreader program, its DATA listing, its binary, any disassembly of it, and any Commodore ROM are never committed; the oracle reads the git-ignored `local/proofreader.bas` and skips when that file is absent; algorithms are documented in the project's own words in `docs/algorithm.md`; only free replacement ROMs are used in the browser; user scans are processed in the browser and nothing is uploaded unless the user enables the optional vision adapter; and `.kiro` is never added to `.gitignore`.
3. THE Steering_Set SHALL contain `testing.md` whose Front_Matter is `inclusion: fileMatch` with a `fileMatchPattern` array covering test files (`**/*.test.ts`), Vitest configuration files (`**/vitest.config.ts`), `tools/**` and `docs/**`.
4. THE `testing.md` steering file SHALL state: property-based tests first for pure logic, with fast-check, at least 100 runs, one property per `test/properties/pNN-*.test.ts` file headed `// Feature: <spec>, Property N: <statement>`; tests that need `petcat`, `x64sc` or the oracle's private files skip cleanly with Vitest's skip reporting and a reason when the tool or file is absent; wall-clock timing assertions live only in the Perf_Project; evaluation numbers are never edited by hand; and every number in `docs/` comes from a script or command that was run, cited next to the number.

### Requirement 3: COMPUTE!'s Gazette C64 checksum dialect steering

**User Story:** As the developer of the later checksum-engine spec, I want the known and unknown facts of the February 1986 "New Automatic Proofreader" checksum written down, so that Kiro neither invents the algorithm nor forgets an open question.

#### Acceptance Criteria

1. THE Steering_Set SHALL contain `dialect-compute-c64.md` whose Front_Matter is `inclusion: fileMatch` with `fileMatchPattern: ["packages/dialects/**", "tools/oracle/**"]`.
2. THE `dialect-compute-c64.md` steering file SHALL list as KNOWN, for the COMPUTE!'s Gazette February 1986 "New Automatic Proofreader": the checksum is computed on the line as typed, before tokenizing; a two-byte running total is seeded from the low and high bytes of the line number; each character's value is multiplied by its position and added; spaces outside quotes are ignored and spaces inside quotes are counted; the two bytes are combined by XOR and shown as two letters; keyword abbreviations change the checksum; and the format used before February 1986 is incompatible.
3. THE `dialect-compute-c64.md` steering file SHALL list as UNKNOWN, to be resolved by the checksum-engine spec: whether the line-number digits are scanned as text; whether the position counts ignored spaces and whether it starts at 0 or 1; the overflow or modulus behaviour; the exact byte-to-letter mapping and the full code alphabet; and the layout of the printed code.
4. THE `dialect-compute-c64.md` steering file SHALL state that an UNKNOWN item moves to KNOWN only with evidence recorded in the Decisions_Log (for example an oracle run against `local/proofreader.bas`), and SHALL contain no Proofreader program text, DATA values or disassembly.

### Requirement 4: Verified steering and hook formats

**User Story:** As the developer, I want the steering front-matter and hook file formats checked against the Kiro docs and recorded, so that the files actually load and the evidence is visible.

#### Acceptance Criteria

1. THE Decisions_Log SHALL contain an entry recording the Front_Matter format read from https://kiro.dev/docs/steering/ (the `inclusion` values `always`, `fileMatch`, `manual` and `auto`, `fileMatchPattern` as a string or an array, and `name` plus `description` for `auto`), the date it was read, and the inclusion mode chosen for each file in the Steering_Set with its reason.
2. THE Decisions_Log SHALL contain an entry recording the Hook_Format read from https://kiro.dev/docs/hooks/ (location `.kiro/hooks/<id>.json`, `"version": "v1"`, the trigger names used, the command exit-code behaviour), the date it was read, and the observed STDIN payload field that carried the file path (assumption A5).
3. THE `.gitignore` file SHALL contain no pattern that matches `.kiro` or a path under it, such that `git check-ignore -v .kiro`, `git check-ignore -v .kiro/steering` and `git check-ignore -v .kiro/hooks` each print nothing.

### Requirement 5: Kiro usage log

**User Story:** As a hackathon entrant, I want a dated log of how I used Kiro, backed by evidence in the Repository, so that judges can check each claim.

#### Acceptance Criteria

1. THE Kiro_Log SHALL begin with a short statement of its purpose and the Log_Entry template, and SHALL contain only Log_Entry sections after it, each with all five bullets in the order defined in the glossary.
2. THE Kiro_Log SHALL contain back-filled Log_Entry sections for the `basic-core` spec covering at least: the spec-driven build of `basic-core` (requirements, design, tasks and task execution); the Property 22 petcat counterexample `0 DATA":"END" `, where petcat diverges from the C64 ROM, confirmed in `x64sc`; the `x64sc` ROM confirmation of the three petcat parity exclusions; and the `A $=1` lint decision (spaces before a `$`/`%` type suffix, Requirement 8.10 of `basic-core`).
3. WHEN a Log_Entry states a fact, THE Log_Entry SHALL cite in its `Evidence` bullet at least one file path, commit hash or screenshot path that exists in the Repository and shows that fact.
4. IF no evidence for a reported event exists in the Repository, THEN THE Kiro_Log SHALL either omit the event or record it with the `Evidence` bullet reading `none in repository (reported by the developer, not independently verified)`; this applies to the Property 17 generator flaw with counterexample `DATAREM:(`, for which no artifact was found in `packages/`, `docs/`, `.kiro/specs/` or the git history when this spec was written.
5. THE Kiro_Log SHALL contain a Log_Entry for the `project-foundation` spec, appended after the back-filled entries, citing this spec's directory, the files it delivers, and the delivering commit by its message `chore: steering docs, CI, lint, listing guard hook, kiro log` (a commit cannot contain its own hash).

### Requirement 6: Licence inventory

**User Story:** As the project owner, I want the licences of my code and dependencies listed from the installed packages, so that the licence position is accurate before any emulator code ships.

#### Acceptance Criteria

1. THE Licenses_Doc SHALL state that the project's own code is under the MIT licence, referring to the root `LICENSE` file.
2. THE Licenses_Doc SHALL list every Direct_Dev_Dependency with its installed version and the `license` field read from its `node_modules/<name>/package.json`, the workspace package that declares it, and the command used to read them.
3. THE Licenses_Doc SHALL state that emulator licensing is decided later by the browser-emulator spike, that the VirtualC64 web port is reported as GPL on its project page and must be verified by that spike, and that IF GPL-licensed code ships in the Repository, THEN the Repository is relicensed under GPL-3.0.
4. THE Licenses_Doc SHALL state that no Commodore ROM and no Automatic Proofreader material is distributed, referring to `legal.md`.

### Requirement 7: Workspace linting

**User Story:** As the developer, I want one lint command for the whole workspace, so that CI and Kiro hooks can enforce the same rules.

#### Acceptance Criteria

1. THE Lint_Setup SHALL consist of an ESLint flat configuration file at the Repository root that applies the ESLint recommended rules and the typescript-eslint recommended rules to every `.ts`, `.mts`, `.cts`, `.js` and `.mjs` file outside `node_modules/`, `dist/`, `coverage/` and `local/`.
2. WHEN a developer runs `pnpm lint` from the Repository root, THE Lint_Setup SHALL lint the workspace once without waiting for input and without modifying files, exiting 0 when no rule reports an error or warning and non-zero otherwise.
3. WHEN `pnpm lint` is first run on the existing code, THE Lint_Setup SHALL be made to pass by minimal source fixes or by rule settings, and each rule that is disabled or reconfigured SHALL carry a comment in the configuration file giving the reason.
4. THE Lint_Setup SHALL declare its packages (`eslint`, `@eslint/js`, `typescript-eslint`, and `typescript` 6.0.x per assumption A3) as root dev dependencies, and the Decisions_Log SHALL record the TypeScript version split and the peer range that caused it.

### Requirement 8: Continuous integration

**User Story:** As the developer, I want CI to run lint, type-check, tests and the listing guard on every push and pull request, so that a broken or non-compliant change is caught before review.

#### Acceptance Criteria

1. THE CI_Workflow SHALL run on `push` and `pull_request` events.
2. WHEN the CI_Workflow runs, THE CI_Workflow SHALL check out the Repository, install pnpm at the version given by the root `packageManager` field, set up Node 24, run `pnpm install --frozen-lockfile`, and then run `pnpm lint`, `pnpm typecheck`, `pnpm test` and the Listing_Guard over all tracked files, failing the job when any of these exits non-zero.
3. WHILE `petcat`, `x64sc` or the oracle's private file `local/proofreader.bas` is absent on the CI runner, THE CI_Workflow test step SHALL report the tests that need them as skipped and SHALL exit 0 when every other test passes.
4. THE CI_Workflow SHALL contain a clearly marked comment at the place where later specs add app build steps.
5. WHERE the repository secret `KIRO_API_KEY` is configured, THE CI_Workflow SHALL run, on `pull_request` events only, a separate non-blocking job that installs the Kiro CLI and runs a read-only headless review with `kiro-cli chat --v3 --no-interactive --trust-tools=read_file,grep_search`, so that a failure of that job does not fail the workflow.
6. IF the repository secret `KIRO_API_KEY` is absent, as on pull requests from forks, THEN THE CI_Workflow SHALL skip the Kiro CLI install and review steps and report the job as successful.
7. THE Decisions_Log SHALL record the Kiro CLI headless flags with their source URL and read date (assumption A7), and that the review job has not been exercised in CI until a `KIRO_API_KEY` secret is added.

### Requirement 9: Isolated timing checks

**User Story:** As the developer, I want timing assertions to run alone, so that the 500 ms crunch check no longer fails when other tests load the CPU.

#### Acceptance Criteria

1. THE Crunch_Timing_Check SHALL be moved from `packages/core/test/tokenize.test.ts` into a file under `packages/core/test/perf/`, keeping its input line, its 10,000-call loop and its 500 ms threshold unchanged.
2. THE Perf_Project SHALL run its test files one at a time, so that the Crunch_Timing_Check and the existing lint performance test are never timed concurrently with each other or with any other test file.
3. WHEN `pnpm --filter @revenant/core test` runs, THE Perf_Project SHALL still start only after the `unit` project has finished.
4. THE `packages/core/test/tokenize.test.ts` file SHALL keep every other test it contains unchanged.

### Requirement 10: Listing guard detection

**User Story:** As the project owner, I want a detector for printed type-in listings and machine-code dumps, so that copyrighted magazine content cannot slip into the Repository.

#### Acceptance Criteria

1. WHEN the Guard_Scanner receives a file path that is not an Exempt_Path and text containing at least Listing_Threshold Listing_Line lines, THE Guard_Scanner SHALL return a finding of kind `listing` with the count, the threshold and the 1-based numbers of the matching lines.
2. WHEN the Guard_Scanner receives a file path that is not an Exempt_Path and text containing at least Dump_Threshold Byte_Dump_Line lines, THE Guard_Scanner SHALL return a finding of kind `byte-dump` with the count, the threshold and the 1-based numbers of the matching lines.
3. WHEN the Guard_Scanner receives text with fewer than Listing_Threshold Listing_Line lines and fewer than Dump_Threshold Byte_Dump_Line lines, THE Guard_Scanner SHALL return no finding.
4. WHEN the Guard_Scanner receives an Exempt_Path, THE Guard_Scanner SHALL return no finding for any text.
5. THE Guard_Scanner SHALL treat a line as a Byte_Dump_Line only when every integer in the qualifying run is from 0 to 255, so that a run containing a larger value (such as a line number list `1000, 2000, …`) does not qualify.
6. THE Guard_Scanner SHALL be a pure function that performs no input or output and returns deeply equal results for equal arguments.
7. THE Listing_Guard SHALL define Listing_Threshold, Dump_Threshold and the exclusion list as named, exported constants with comments giving the reason for each value, and the exclusion list SHALL be empty unless a clearly synthetic fixture needs it, in which case each entry SHALL carry a path and a one-line reason.
8. WHEN the Guard_CLI scans every file tracked in the Repository at the time this feature is delivered, THE Guard_CLI SHALL report no finding.

### Requirement 11: Listing guard command line

**User Story:** As the developer, I want the guard to run on named files, on staged files, on all tracked files, and from a Kiro hook, so that one tool serves the editor, git and CI.

#### Acceptance Criteria

1. WHEN the Guard_CLI is run with one or more file paths, THE Guard_CLI SHALL scan each of those files.
2. WHEN the Guard_CLI is run with `--staged`, THE Guard_CLI SHALL scan each file that is added, copied, modified or renamed in the git index.
3. WHEN the Guard_CLI is run with `--all`, THE Guard_CLI SHALL scan each file listed by `git ls-files`.
4. WHEN the Guard_CLI is run with `--hook`, THE Guard_CLI SHALL read a JSON document from standard input, scan each string value in it that names an existing regular file inside the Repository, and, IF no such value is found, THEN scan the files that `git status --porcelain` reports as modified or untracked; on success it SHALL print one line naming the files scanned and the JSON key that held each path.
5. THE Guard_CLI SHALL skip, without a finding, a path that does not exist, a path that is not a regular file, and a file whose first 8,192 bytes contain a NUL byte.
6. WHEN at least one finding is reported, THE Guard_CLI SHALL write to standard error, for each finding, the file path, the finding kind, the count, the threshold and at most the first 5 matching line numbers, without printing the matching line content, and SHALL exit with status 1.
7. WHEN no finding is reported, THE Guard_CLI SHALL exit with status 0; IF the arguments are invalid or a git command fails, THEN THE Guard_CLI SHALL write the reason to standard error and exit with status 2.
8. THE Repository root `package.json` SHALL provide a script `guard:listings` that runs the Guard_CLI with `--all` without waiting for input.

### Requirement 12: Listing guard wiring

**User Story:** As the developer, I want the guard to run automatically when Kiro writes a file and in CI, so that a listing is stopped at the moment it appears.

#### Acceptance Criteria

1. THE Guard_Hook SHALL follow the Hook_Format and define two command hooks, one with trigger `PostFileSave` and one with trigger `PostFileCreate`, each running the Guard_CLI with `--hook` from the Repository root with a timeout of at most 30 seconds.
2. WHEN Kiro saves or creates a file that is not an Exempt_Path and contains at least Listing_Threshold Listing_Line lines, THE Guard_Hook SHALL cause the Guard_CLI to exit with status 1, so that Kiro passes the Guard_CLI's standard error to the agent as a hook error.
3. THE CI_Workflow SHALL run the Guard_CLI with `--all` as a step of the job defined in Requirement 8.2.
4. WHERE a developer opts in with `git config core.hooksPath .githooks`, THE `.githooks/pre-commit` script SHALL run the Guard_CLI with `--staged` and block the commit when the Guard_CLI exits non-zero; the script SHALL need no package beyond Node and git, and the opt-in command SHALL be documented in the Decisions_Log.

### Requirement 13: Verification, commit and push

**User Story:** As the developer, I want one final check and one scoped commit, so that the foundation lands on `main` cleanly and nothing private is included.

#### Acceptance Criteria

1. WHEN the feature is complete, THE Repository SHALL pass `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm guard:listings`, each exiting 0 when run from the root.
2. WHEN the feature is committed, THE commit SHALL stage only the paths created or changed by this spec, named explicitly, and SHALL include nothing under `local/`.
3. WHEN the commit is created, THE commit message SHALL be `chore: steering docs, CI, lint, listing guard hook, kiro log`, and the branch SHALL be pushed with `git push origin HEAD` without force.
