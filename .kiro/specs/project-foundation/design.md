# Design Document

## Overview

`project-foundation` adds the non-engine scaffolding of Revenant's Phase 0.1. It has six parts, and each one leaves a file a judge can open:

1. **Steering** (`.kiro/steering/*.md`): six Markdown files with verified Kiro front matter. Four load in every session (`product`, `tech`, `structure`, `legal`). Two load only when matching files are in play (`testing`, `dialect-compute-c64`).
2. **Kiro log** (`docs/kiro-log.md`): a fixed-template, evidence-cited record of Kiro use, back-filled for `basic-core`.
3. **Licence inventory** (`docs/licenses.md`): generated from installed `package.json` files by `tools/license-report/report.mjs`.
4. **Linting**: ESLint 10 flat config with typescript-eslint, run by `pnpm lint`.
5. **CI** (`.github/workflows/ci.yml`): lint, type-check, test and the listing guard on push and pull request, plus an optional Kiro CLI review job. The crunch timing check moves into the `perf` Vitest project, which now runs its files one at a time.
6. **Listing guard** (`tools/listing-guard`): a pure scanner plus a CLI, wired as a Kiro hook (`.kiro/hooks/listing-guard.json`), as a CI step and as an opt-in git pre-commit hook.

The only part with non-trivial logic is the listing guard's scanner, a pure function over (path, text). It gets the property-based tests. Everything else is configuration or documentation and is checked by example tests, by running the commands, or by `git check-ignore`.

### Research notes (verified 2026-11-29)

- **Steering front matter** ([kiro.dev/docs/steering](https://kiro.dev/docs/steering/)): YAML between `---` lines at the very top of the file. `inclusion: always` loads in every interaction. `inclusion: fileMatch` with `fileMatchPattern` (a string or an array of globs) loads when matching files are being worked on. `inclusion: manual` loads on `#name` reference. `inclusion: auto` needs `name` and `description` and loads when the request matches the description. Foundation files `product.md`, `tech.md`, `structure.md` are the documented defaults. Content was rephrased for compliance with licensing restrictions.
- **Hooks** ([kiro.dev/docs/hooks](https://kiro.dev/docs/hooks/), [hook types](https://kiro.dev/docs/hooks/types/), [hook actions](https://kiro.dev/docs/hooks/actions/)): one JSON file per hook set at `.kiro/hooks/<id>.json`, schema `{ "version": "v1", "hooks": [{ "name", "trigger", "matcher"?, "action": { "type": "command", "command" }, "timeout"? }] }`. File triggers are `PostFileCreate`, `PostFileSave`, `PostFileDelete`, available in the IDE and CLI V3. A command action runs in the project root and gets session context as JSON on STDIN. Exit 0 adds STDOUT to the agent's context. Any other exit sends STDERR to the agent and marks the hook as failed. The docs say the STDIN JSON carries the saved file path but do not name the field, so the guard does not depend on a field name (assumption A5). Content was rephrased for compliance with licensing restrictions.
- **Kiro CLI headless** ([kiro.dev/docs/cli/headless](https://kiro.dev/docs/cli/headless/)): `kiro-cli chat --v3 --no-interactive --trust-tools=<ids> "<prompt>"`, authenticated by the `KIRO_API_KEY` environment variable. The docs' GitHub Actions example installs with `curl -fsSL https://cli.kiro.dev/install | bash`. The docs recommend naming the harness (`--v3`) and trusting only the needed tools. Content was rephrased for compliance with licensing restrictions.
- **typescript-eslint and TypeScript 7**: the installed `typescript` 7.0.2 exposes only `./lib/version.cjs` and `./unstable/*` entry points, with no classic compiler API. `npm view typescript-eslint peerDependencies` reports `typescript: '>=4.8.4 <6.1.0'` and `eslint: '^8.57.0 || ^9.0.0 || ^10.0.0'` for version 8.74.0. The newest 6.0.x on npm is 6.0.3. So the root gets `typescript@~6.0.3` for the parser only (assumption A3).
- **Vitest per-project file parallelism**: in the installed Vitest 5.1.2, `fileParallelism` and `maxWorkers` are in `PROJECT_CLI_OVERRIDES` (`dist/chunks/index.*.js`), the list of options a project may set for itself. So the `perf` project can set `fileParallelism: false` without changing the `unit` project.
- **Node type stripping**: Node 24.2.0 runs a `.ts` file directly and resolves `./x.ts` imports. It prints an `ExperimentalWarning`, which `--disable-warning=ExperimentalWarning` suppresses. Checked locally with a two-file sample.
- **Calibration of the guard thresholds**: on the currently tracked files, no file has any Listing_Line or hex-dump line. The most comma-separated byte literals in one file are in `packages/core/test/prg.test.ts`: 5 lines with 8 or more values, 8 lines with 6 or more. Listing_Threshold 10 and Dump_Threshold 16 (with 8 values per line) leave clear margin, while a real type-in listing (dozens of checksummed lines) or a machine-code dump (a few hundred bytes, so 40 or more lines of 8) is flagged.

## Architecture

```mermaid
flowchart LR
  subgraph kiro[".kiro/"]
    steer["steering/*.md\n(always / fileMatch)"]
    hook["hooks/listing-guard.json\nPostFileSave, PostFileCreate"]
    spec["specs/project-foundation"]
  end
  subgraph guard["tools/listing-guard"]
    scan["src/scan.ts\nscanText() (pure)"]
    run["src/run.ts\nrunGuard(argv, deps)"]
    cli["src/cli.ts\nprocess entry"]
  end
  githook[".githooks/pre-commit\n(opt-in)"]
  ci[".github/workflows/ci.yml"]
  lint["eslint.config.mjs\npnpm lint"]
  lic["tools/license-report/report.mjs"]
  docs["docs/\nkiro-log.md, licenses.md,\ndecisions.md"]

  hook -- "--hook (STDIN JSON)" --> cli
  githook -- "--staged" --> cli
  ci -- "--all" --> cli
  ci --> lint
  cli --> run --> scan
  lic --> docs
```

Dependency direction: `cli.ts` → `run.ts` → `scan.ts`. `scan.ts` imports nothing. `run.ts` reaches the file system, git and STDIN only through an injected `GuardDeps` object, so its behaviour is unit-tested without a real repository. `cli.ts` wires the real dependencies and calls `process.exit`.

## Components and Interfaces

### Steering files (`.kiro/steering/`)

| File                     | Front matter                                                                                               | Reason for the mode                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `product.md`             | `inclusion: always`                                                                                        | Product purpose and limits apply to every decision.                                                                                 |
| `tech.md`                | `inclusion: always`                                                                                        | Stack choices apply to all code.                                                                                                    |
| `structure.md`           | `inclusion: always`                                                                                        | Placement of every new file.                                                                                                        |
| `legal.md`               | `inclusion: always`                                                                                        | A legal rule that loads only sometimes can be missed; these must apply to every write.                                              |
| `testing.md`             | `inclusion: fileMatch`, `fileMatchPattern: ["**/*.test.ts", "**/vitest.config.ts", "tools/**", "docs/**"]` | Needed when writing tests, tools or docs (where the "numbers come from scripts" rule applies); not needed for, say, editing app UI. |
| `dialect-compute-c64.md` | `inclusion: fileMatch`, `fileMatchPattern: ["packages/dialects/**", "tools/oracle/**"]`                    | Checksum facts are only relevant to the dialect and oracle code.                                                                    |

No file uses `manual` or `auto`; the Decisions_Log entry says so and why (each file has a clear always or file-based trigger).

Content outline, each file short (roughly 30–80 lines), in plain prose and bullets:

- `product.md`: one-paragraph pitch; audience; App A Photo-to-Playable (photo → OCR → checksum-guided repair with `VERIFIED` / `AMBIGUOUS` / `UNRESOLVED` per line → user resolves the rest → tokenize → PRG → run in a browser C64); App B Typesetter (renders a BASIC program as a printed type-in listing with checksum codes; assumption A2); one engine (`@revenant/core` plus dialects, OCR adapters and the emulator bridge) under both; demo flow; limits (only dialects with a plugin, starting with COMPUTE!'s Gazette C64 from February 1986; poor photos defeat OCR; a checksum detects but does not uniquely repair; users bring their own magazine; not mass-market).
- `tech.md`: the stack list of Requirement 1.3, the TypeScript 7 / 6.0.x split, Node 24 and pnpm 10.34.9, ESM everywhere, no runtime network calls by default, `petcat` and `x64sc` used only by tests that skip when absent.
- `structure.md`: a tree of the layout with `(exists)` or `(planned)` tags; `packages/dialects/<id>/` rule; `corpus/` own listing only; `local/` git-ignored; `tools/` for repo tooling (`listing-guard`, `license-report`, `oracle`); `docs/` (`decisions.md`, `kiro-log.md`, `licenses.md`, later `algorithm.md`); `crew/` for the Kiro Crew setup (planned).
- `legal.md`: the rules of Requirement 2.2 as a numbered list, each with a one-line reason, plus "the listing guard enforces rules 1–3 mechanically; it is a backstop, not a licence".
- `testing.md`: the rules of Requirement 2.4, with the `describe.skipIf(!tool)` pattern used by `p22-petcat-parity.test.ts` as the reference example (`#[[file:packages/core/test/properties/p22-petcat-parity.test.ts]]` is not used, to keep the steering small; the path is named in prose).
- `dialect-compute-c64.md`: KNOWN and UNKNOWN lists of Requirement 3.2 and 3.3, the evidence rule of 3.4, and the pointer to the checksum-engine spec as the owner of the unknowns.

### Kiro log (`docs/kiro-log.md`)

Header: one paragraph of purpose and the template. Each entry is a level-2 heading `<YYYY-MM-DD> — <phase/task>` followed by exactly these bullets, in order:

- `**Kiro feature used:** …`
- `**What I asked / configured:** …`
- `**What Kiro produced:** …`
- `**What went wrong or surprised me:** …`
- `**Evidence:** <file path, commit hash, or screenshot path>`

Back-filled entries (all dated 2026-11-29, the date of every `basic-core` commit) and the evidence each must cite. Every path and hash below was checked to exist when this design was written.

| Entry                                       | Kiro feature                                               | Evidence to cite                                                                                                                                                                                                                                                                    |
| ------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| basic-core spec authoring                   | Specs, requirements-first workflow                         | `.kiro/specs/basic-core/requirements.md`, `design.md`, commit `588c31a`; `tasks.md`, commit `fdc6d85`                                                                                                                                                                               |
| basic-core task execution with PBT          | Spec task execution, PBT status tracking                   | `.kiro/specs/basic-core/tasks.meta.json` (`pbtResults`), `packages/core/test/properties/`, commits `bc173ca`, `6f87c00`, `91d752e`, `8264960`                                                                                                                                       |
| Property 22 counterexample `0 DATA":"END" ` | PBT (differential, petcat)                                 | `docs/decisions.md` ("petcat parity findings", excluded pattern 3), `packages/core/test/properties/p22-petcat-parity.test.ts`, commit `8264960`                                                                                                                                     |
| ROM confirmation in `x64sc`                 | Spec task execution with shell tools                       | `docs/decisions.md` ("ROM confirmation of the petcat parity exclusions", and the corrected x64sc flags entry: segfault without `+logcolorize`, `-limitcycles` exits 1), `packages/core/test/helpers/x64sc.ts`, `packages/core/test/x64sc.rom-divergences.test.ts`, commit `4b8e15a` |
| `A $=1` lint decision                       | Spec iteration (requirements change, then tasks 15.1–15.3) | `.kiro/specs/basic-core/requirements.md` Req 8.10, `tasks.md` task 15, `packages/core/test/lint.scanners.varname.test.ts`, `p16-lint-no-false-positives.test.ts` header, commit `4b8e15a`                                                                                           |
| Property 17 generator flaw `DATAREM:(`      | PBT                                                        | No artifact found. Recorded with `Evidence: none in repository (reported by the developer, not independently verified)`, or omitted (Requirement 5.4)                                                                                                                               |

The implementer re-reads each cited file before writing the entry and writes only what that file shows. The `project-foundation` entry is appended last, dated with `date +%F` on the day of the commit, and cites `.kiro/specs/project-foundation/`, `.kiro/steering/`, `.kiro/hooks/listing-guard.json`, `tools/listing-guard/` and `.github/workflows/ci.yml`. A commit cannot contain its own hash, so the entry names the delivering commit by its message, `chore: steering docs, CI, lint, listing guard hook, kiro log`.

### Licence report (`tools/license-report/report.mjs`)

A plain ESM script with no dependencies, run as `node tools/license-report/report.mjs`. It reads the root `package.json` and every `package.json` under `packages/*`, `apps/*` and `tools/*` (the `pnpm-workspace.yaml` globs, hard-coded and commented), and for each `devDependencies` entry reads `<declaring dir>/node_modules/<name>/package.json`. It prints a Markdown table `| Package | Version | License | Declared in |`, sorted by package then declaring package. A missing `node_modules` entry prints `NOT INSTALLED` instead of guessing. `docs/licenses.md` pastes this output and names the command and date. At the time of writing the existing rows are `@types/node 24.19.4 MIT`, `fast-check 4.11.0 MIT`, `typescript 7.0.2 Apache-2.0`, `vitest 5.1.2 MIT` (declared in `@revenant/core`), and the lint and guard dependencies are added by this spec.

### Lint setup

Root `package.json` additions:

```json
{
  "scripts": {
    "lint": "eslint . --max-warnings 0",
    "guard:listings": "node --disable-warning=ExperimentalWarning tools/listing-guard/src/cli.ts --all"
  },
  "devDependencies": {
    "@eslint/js": "^10",
    "eslint": "^10",
    "typescript": "~6.0.3",
    "typescript-eslint": "^8.74.0"
  }
}
```

Exact versions are whatever `pnpm add -Dw` resolves within these ranges; the lockfile is committed. `--max-warnings 0` makes warnings fail too (Requirement 7.2).

`eslint.config.mjs` (plain JavaScript, so ESLint needs no TypeScript config loader):

```js
// @ts-check
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**', 'local/**'],
  },
  js.configs.recommended,
  // Not the type-checked presets: those need a TypeScript program, and the
  // parser's TypeScript (6.0.x) differs from the TypeScript 7 used by `tsc`.
  ...tseslint.configs.recommended,
  {
    rules: {
      // Underscore-prefixed parameters are deliberately unused callback
      // arguments (e.g. `(_text, index) =>` in tokenize.test.ts).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
)
```

The `no-unused-vars` override is the expected tuning; any other rule change found necessary on the first run gets its own commented entry, and source fixes are preferred when they are one-line and behaviour-preserving. If `tseslint.config` is deprecated in the installed version, the implementer uses `defineConfig` from `eslint/config` with the same content. Plain `.js`/`.mjs` files outside `src/` (the config itself and `report.mjs`) need Node globals; if `no-undef` reports `process` or `console`, a block for `**/*.mjs` sets `languageOptions.globals` from the `globals` package, which is then added as a dev dependency.

### CI workflow (`.github/workflows/ci.yml`)

```yaml
name: CI
on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: pnpm/action-setup@v6 # no `version`: reads packageManager
      - uses: actions/setup-node@v7
        with:
          node-version: 24
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm lint
      - run: pnpm typecheck
      - run: pnpm test # petcat / x64sc / oracle tests skip here
      - run: pnpm guard:listings
      # --- App builds: later specs add `pnpm --filter <app> build` steps here ---

  kiro-review:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    continue-on-error: true
    env:
      KIRO_API_KEY: ${{ secrets.KIRO_API_KEY }}
    steps:
      - uses: actions/checkout@v7
      - name: Skip when no Kiro API key
        if: env.KIRO_API_KEY == ''
        run: echo "KIRO_API_KEY not configured; skipping Kiro review"
      - name: Install Kiro CLI
        if: env.KIRO_API_KEY != ''
        run: curl -fsSL https://cli.kiro.dev/install | bash
      - name: Kiro headless review (read-only)
        if: env.KIRO_API_KEY != ''
        run: >
          kiro-cli chat --v3 --no-interactive --trust-tools=read_file,grep_search
          "Review the changes in this pull request against .kiro/steering/legal.md and .kiro/steering/testing.md. Report rule violations with file and line. Do not modify files."
```

Notes:

- The action major versions are the ones above unless a newer major is the documented current release when the task runs; the implementer checks each action's README and records the versions used.
- `secrets` cannot be read in a job-level `if`, so the secret is mapped into `env` and tested per step. Fork pull requests get an empty secret, so the review steps are skipped and the job passes (Requirement 8.6).
- `continue-on-error: true` keeps the review advisory (Requirement 8.5). Whether `kiro-cli` is on `PATH` right after the install script on `ubuntu-latest` is not verified until a key exists; the Decisions_Log entry says so (Requirement 8.7).
- CI installs no VICE. `packages/core` tests that need `petcat` or `x64sc` already use `describe.skipIf` and are reported as skipped (Requirement 8.3). The earlier Decisions_Log note "Linux CI will use the distribution's `vice` package" stays a later option; this spec does not add it.

### Perf isolation (`packages/core`)

- New file `packages/core/test/perf/crunch.perf.test.ts`: the `describe('crunch performance smoke check')` block moved verbatim from `tokenize.test.ts`, with its imports (`crunch` from `../../src/tokenize`) and a header comment saying why it lives in the perf project. Same line, same 10,000 iterations, same `toBeLessThan(500)`.
- `packages/core/test/tokenize.test.ts`: only that `describe` block and any import it alone used are removed.
- `packages/core/vitest.config.ts`: the `perf` project adds `fileParallelism: false`, with a comment that perf files must not time each other. `sequence.groupOrder: 1` stays, so `perf` still starts after `unit`.

### Listing guard (`tools/listing-guard`)

Layout:

```
tools/listing-guard/
  package.json        @revenant/listing-guard, private, type module,
                      scripts: test (vitest run), typecheck (tsc --noEmit);
                      devDependencies: typescript ^7.0.2, vitest ^5.1.2,
                      fast-check ^4.11.0, @types/node ^24.19.4 (same as core)
  tsconfig.json       extends ../../tsconfig.base.json; types: [node];
                      allowImportingTsExtensions: true (needs noEmit, set in base)
  vitest.config.ts    node environment, no watch, include test/**/*.test.ts
  src/scan.ts         pure detection
  src/run.ts          argument handling, file selection, reporting (injected deps)
  src/cli.ts          real deps + process.exit
  test/scan.test.ts, test/run.test.ts, test/properties/p0N-*.test.ts
```

Relative imports in `src/` carry the `.ts` extension (`import { scanText } from './scan.ts'`) so Node's type stripping can run `cli.ts` directly. Source uses only erasable TypeScript syntax (no `enum`, `namespace` or parameter properties).

`src/scan.ts`:

```ts
/** A file with at least this many Listing_Line lines is flagged. A real
 *  type-in listing has dozens of checksummed lines; docs may quote a few. */
export const LISTING_THRESHOLD = 10
/** A file with at least this many Byte_Dump_Line lines is flagged. A few
 *  hundred machine-code bytes at 8 per line is 40+ lines; the most in a
 *  tracked file today is 5 (packages/core/test/prg.test.ts). */
export const DUMP_THRESHOLD = 16
/** Minimum byte literals in one comma run or hex-dump line. */
export const MIN_BYTES_PER_LINE = 8
/** First path segments that are always exempt: our own corpus, private files. */
export const EXEMPT_ROOTS: readonly string[] = ['corpus', 'local']
/** Extra exempt paths. Empty: guard tests build fixtures in memory. */
export const EXCLUSIONS: readonly {
  readonly path: string
  readonly reason: string
}[] = []

export type FindingKind = 'listing' | 'byte-dump'
export interface Finding {
  readonly kind: FindingKind
  readonly count: number
  readonly threshold: number
  /** 1-based line numbers of every matching line, ascending. */
  readonly lines: readonly number[]
}

export function isListingLine(line: string): boolean
export function isByteDumpLine(line: string): boolean
/** Normalises `\` to `/` and a leading `./`, then checks EXEMPT_ROOTS and EXCLUSIONS. */
export function isExemptPath(repoRelativePath: string): boolean
/** Splits on `\n` (dropping a trailing `\r`), counts both shapes, returns 0–2 findings
 *  ordered `listing` then `byte-dump`. Returns [] for exempt paths. */
export function scanText(repoRelativePath: string, text: string): Finding[]
```

Detection rules:

- `isListingLine`: strip trailing `[ \t\r]+`, then test `/^[ \t]*\d{1,5} .+ [A-Z0-9]{2,3}$/`.
- `isByteDumpLine`, comma form: find runs of integer literals joined by `\s*,\s*`, where a literal is `0x[0-9A-Fa-f]+`, `\$[0-9A-Fa-f]+` or `\d+`, not preceded by a letter, digit, `_` or `$` and not followed by a letter, digit or `_`. A line qualifies if some run has at least `MIN_BYTES_PER_LINE` consecutive literals whose values are all 0–255. This covers `DATA 169,0,141,32,208,…` (with or without a line number and a trailing checksum code), `[0xa9, 0x00, …]` and `$A9,$00,…`.
- `isByteDumpLine`, hex-dump form: `/^\s*(?:(?:[>.]?(?:C:)?)[0-9A-Fa-f]{4}:?\s+)?(?:[0-9A-Fa-f]{2}\s+){7,}[0-9A-Fa-f]{2}(?:\s|$)/`, which allows a trailing ASCII column after the bytes.

`src/run.ts`:

```ts
export interface GuardDeps {
  readonly cwd: string // repository root
  readonly readStdin: () => Promise<string>
  readonly git: (args: readonly string[]) => string // throws on non-zero exit
  readonly stat: (absPath: string) => 'file' | 'other' | 'missing'
  readonly readHead: (absPath: string, bytes: number) => Uint8Array
  readonly readText: (absPath: string) => string
  readonly out: (line: string) => void // stdout
  readonly err: (line: string) => void // stderr
}
/** Returns the process exit status: 0 clean, 1 findings, 2 usage or git error. */
export function runGuard(
  argv: readonly string[],
  deps: GuardDeps,
): Promise<0 | 1 | 2>
```

Modes (exactly one of: paths, `--staged`, `--all`, `--hook`; anything else is exit 2 with a usage line):

- paths: each argument, resolved against `cwd`.
- `--staged`: `git diff --cached --name-only --diff-filter=ACMR -z`.
- `--all`: `git ls-files -z`.
- `--hook`: parse STDIN as JSON (invalid JSON or empty input falls through to the fallback). Walk the value depth-first, collecting `(keyPath, string)` pairs; keep strings that, resolved against `cwd` (absolute paths as-is), name a regular file inside `cwd`. If none, use `git status --porcelain --untracked-files=all -z` entries with status modified (`M` in either column) or untracked (`??`); `--untracked-files=all` makes git list each file inside a new untracked directory instead of a single `?? dir/` entry, which is not a regular file and would never be scanned. On success print `listing-guard: ok, scanned <n> file(s): <path> (from <keyPath>|from git status), …`.

Per file: skip missing and non-regular paths, skip binary (a NUL in the first 8,192 bytes), compute the repo-relative path, call `scanText`. On findings, write one line per finding to stderr, `listing-guard: <path>: <kind> <count> lines (threshold <t>), first at lines <l1>, <l2>, …` (at most 5 line numbers, no content), followed by a hint naming `.kiro/steering/legal.md`, and return 1.

`src/cli.ts`: builds `GuardDeps` from `node:fs`, `node:child_process` (`execFileSync('git', args, { encoding: 'utf8' })`, never a shell), `process.stdin` (read to end; when `process.stdin.isTTY`, resolve `''` at once), then `process.exit(await runGuard(process.argv.slice(2), deps))`.

### Kiro hook (`.kiro/hooks/listing-guard.json`)

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "Listing guard on save",
      "description": "Fails when a saved file outside corpus/ or local/ looks like a printed type-in listing or a 6502 byte dump (see .kiro/steering/legal.md).",
      "trigger": "PostFileSave",
      "action": {
        "type": "command",
        "command": "node --disable-warning=ExperimentalWarning tools/listing-guard/src/cli.ts --hook"
      },
      "timeout": 30
    },
    {
      "name": "Listing guard on create",
      "description": "Same check for newly created files.",
      "trigger": "PostFileCreate",
      "action": {
        "type": "command",
        "command": "node --disable-warning=ExperimentalWarning tools/listing-guard/src/cli.ts --hook"
      },
      "timeout": 30
    }
  ]
}
```

No `matcher`: exemptions live in one place, `scan.ts`, so the hook and CI cannot disagree. Verification: after the hook file exists, the implementer creates a scratch file `guard-hook-check.md` at the repository root with 10 generated Listing_Line lines (made-up text such as `10 PRINT "TEST" AB`), observes the hook failure reported to the agent, records the reported key path from a successful run's STDOUT line in the Decisions_Log, and deletes the scratch file. If the hook does not fire in the session (for example on a surface without file triggers), the Decisions_Log records that, and `run.test.ts` still covers `--hook` with sample payloads.

### Git pre-commit hook (`.githooks/pre-commit`, opt-in)

```sh
#!/bin/sh
# Opt in once: git config core.hooksPath .githooks
exec node --disable-warning=ExperimentalWarning tools/listing-guard/src/cli.ts --staged
```

Committed with the executable bit (`git update-index --chmod=+x` if the file mode is not kept). No task runs `git config`; the opt-in command is in the Decisions_Log and `structure.md`.

### Decisions_Log entries added

1. Steering front-matter format verified (URL, date, modes, the per-file mode table above).
2. Hook format verified (URL, date, triggers, exit codes) and the observed STDIN path field.
3. typescript-eslint peer range and the TypeScript 7 / 6.0.x split.
4. Listing guard thresholds, the calibration counts, exemptions, and the opt-in git hook command.
5. Kiro CLI headless flags (URL, date) and the not-yet-exercised status of the review job.
6. The crunch timing check moved to the perf project, with the flake that motivated it (it failed under concurrent load; no log of that run is in the repository, so the entry says "reported by the developer").

## Data Models

- `Finding` (above): `kind`, `count`, `threshold`, `lines`.
- `GuardDeps` (above): injected I/O.
- Hook STDIN: arbitrary JSON; only string leaves are used.
- Kiro_Log: Markdown sections in the fixed five-bullet template.
- Licence table rows: `{ name, version, license, declaredIn }`, printed as Markdown.

## Correctness Properties

_A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees._

The acceptance-criteria prework is recorded in context via the `prework` tool. Only the Guard_Scanner (Requirement 10) has universal input/output behaviour; the steering files, logs, lint and CI configuration are checked by running commands (SMOKE) or by GitHub and Kiro themselves (INTEGRATION), and the Guard_CLI modes by example tests with injected dependencies. After reflection, 10.3 (no finding below threshold) is the "only if" half of Properties 1 and 2, 10.6 (purity) is asserted inside Properties 1 and 2, and 10.5 (values above 255) is covered by the generator of Property 3 plus boundary examples.

**Shared generators** (`tools/listing-guard/test/arbitraries.ts`):

- `listingLine`: `` `${lineNo} ${text} ${code}` `` with `lineNo` 0–63999 (optionally zero-padded to 5 digits, optionally indented by 0–4 spaces or tabs), `text` a BASIC keyword spelling (`PRINT`, `GOTO`, `POKE`, …) followed by 0–40 characters from `A–Z 0–9 " = + - * / : ; ( ) $ space` (no comma, so the line is never a Byte_Dump_Line; starting with a keyword, so it is never a hex dump), and `code` 2–3 characters of `A–Z0–9`; sometimes trailing spaces or a `\r`.
- `byteDumpLine`: one of (a) `[<lineNo> ]DATA <v1>,…,<vk>[ <code>]`, (b) an array literal line such as `  0xa9, 0x00, …,` or `$A9,$00,…`, (c) a hex dump `[>C:]0801  a9 00 8d …[  ascii]`; k = 8–16 values, each 0–255, case of hex digits random.
- `ordinaryLine`: TypeScript-like lines (indentation, `const x = …`, `import … from '…'`, `// comment`, `}`), Markdown-like lines (`# Heading`, `- bullet`, `1. numbered item`, lowercase prose), lists of 8–16 integers each 256–65535, short byte arrays of 1–7 values, and empty lines. No `ordinaryLine` is a Listing_Line or a Byte_Dump_Line; a unit test asserts this over a large sample.
- `nonExemptPath`: 1–4 segments of `[a-z0-9-]` with an extension, first segment not `corpus` or `local`.
- `exemptPath`: `corpus/…` or `local/…`, sometimes with a leading `./` or with `\` separators.

### Property 1: Listing finding appears exactly at the threshold, with exact lines

For any non-exempt path, any n from 0 to 30, and any interleaving of n `listingLine` lines with 0–200 `ordinaryLine` lines, `scanText(path, text)` contains a `listing` finding if and only if n ≥ `LISTING_THRESHOLD`; when present, its `count` is n, its `threshold` is `LISTING_THRESHOLD` and its `lines` are the 1-based positions of the listing lines in ascending order; and a second call with the same arguments returns a deeply equal result.

**Validates: Requirements 10.1, 10.3, 10.6**

### Property 2: Byte-dump finding appears exactly at the threshold, with exact lines

For any non-exempt path, any m from 0 to 40, and any interleaving of m `byteDumpLine` lines (of any of the three forms) with 0–200 `ordinaryLine` lines, `scanText(path, text)` contains a `byte-dump` finding if and only if m ≥ `DUMP_THRESHOLD`; when present, its `count` is m, its `threshold` is `DUMP_THRESHOLD` and its `lines` are the 1-based positions of the dump lines in ascending order; and a second call returns a deeply equal result. (A DATA line with a trailing code may also count as a Listing_Line; this property makes no claim about the `listing` finding.)

**Validates: Requirements 10.2, 10.3, 10.6**

### Property 3: Ordinary TypeScript and Markdown are never flagged

For any non-exempt path and any text of 0–300 `ordinaryLine` lines joined by `\n` or `\r\n`, `scanText(path, text)` returns an empty list. This includes lists of 8 or more integers whose values exceed 255 and byte arrays shorter than 8 values.

**Validates: Requirements 10.3, 10.5**

### Property 4: Exempt paths are never flagged

For any `exemptPath` and any text, including text with more than `LISTING_THRESHOLD` `listingLine` lines and more than `DUMP_THRESHOLD` `byteDumpLine` lines, `scanText(path, text)` returns an empty list.

**Validates: Requirements 10.4**

## Error Handling

- **Guard_Scanner** never throws for any string path or text; it has no error cases.
- **Guard_CLI** exit statuses: `0` no findings; `1` one or more findings (reported on stderr with path, kind, count, threshold and at most 5 line numbers, never line content); `2` invalid arguments (no mode, more than one mode, unknown flag) or a failed git command, with the reason on stderr. Missing paths, non-regular files and binary files are skipped silently, because a hook may fire for a file that was then deleted or for an image. Invalid or empty `--hook` STDIN is not an error; it falls back to `git status`.
- **Kiro hook**: a non-zero exit sends stderr to the agent as a hook error (documented hook behaviour). The 30 s timeout bounds a slow `git` call.
- **Licence report**: a dependency missing from `node_modules` is printed as `NOT INSTALLED`, never guessed; a `license` field that is not a string (legacy `licenses` arrays) is printed as its JSON.
- **CI**: every step fails the `check` job on a non-zero exit. The `kiro-review` job has `continue-on-error: true` and skips its steps when the secret is empty.

## Testing Strategy

Tooling matches `basic-core`: Vitest (non-watch via `vitest run`) and fast-check, as dev dependencies of `@revenant/listing-guard`. Property tests run at least 100 iterations (`numRuns: 200` is the default here, as the scanner is fast), each in its own `tools/listing-guard/test/properties/pNN-*.test.ts` file starting with `// Feature: project-foundation, Property N: <statement>` and naming the requirement clauses it validates.

**Property-based tests**: Properties 1–4.

**Unit (example) tests**:

- `scan.test.ts`: `isListingLine` on `10 PRINT "HI" AB`, `00010 GOTO 10 XYZ`, `  20 POKE 53280,0 KP` (true) and `1. WHEN the guard`, `10 apples`, `const a = 1` (false); `isByteDumpLine` on a DATA line of 8 values, `0xa9, …` with 8 values, `$A9,…`, `0801  a9 00 8d 20 d0 a9 01 8d`, `>C:0801  01 08 …  ..` (true) and 7 values, `255` vs `256` at the boundary (8 values with one `256` false), `x1, x2, …` identifiers (false); `isExemptPath` for `corpus/a.bas`, `./local/x`, `local\\x`, `corpusx/a` (false), `src/corpus/a` (false); constant values and an empty `EXCLUSIONS` (Req 10.7); every `ordinaryLine` sample is neither shape (generator sanity).
- `run.test.ts` with fake `GuardDeps`: each mode selects the expected files (Req 11.1–11.3); `--hook` with a flat payload, a nested payload, an array, a path outside the repository (ignored), invalid JSON and empty STDIN (fallback to `git status`), and the success line naming the key path (Req 11.4); missing, directory and NUL-containing files are skipped (Req 11.5); a flagged file produces the stderr line without content and exit 1, at most 5 line numbers (Req 11.6); no mode, two modes, an unknown flag and a throwing `git` give exit 2 (Req 11.7).

**Smoke and integration checks** (run in tasks, not as Vitest tests): `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm guard:listings` exit 0; `git check-ignore -v .kiro`, `.kiro/steering` and `.kiro/hooks` print nothing; the perf project output shows `crunch.perf.test.ts` and `lint.perf.test.ts` after all `unit` files; one manual Kiro hook check with a scratch file; the first CI run after push.

**Why PBT applies only to the scanner.** The scanner is a pure function with a large input space (line shapes, counts, interleavings, path spellings), and its contract is a threshold rule that is easy to state for all inputs. The rest of this spec is configuration and documentation, where a property would have no input to vary.
