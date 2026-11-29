# Decisions

Each entry: date, decision, reason, evidence.

## 2026-11-29: VICE built from source (headless), gh from the official release

- **Decision:** VICE 3.10 is built from the official source tarball with `--enable-headlessui` and installed to `~/.local`. The GitHub CLI is the official `gh_2.106.0_macOS_amd64.zip` release binary, checked against the published SHA-256 list, also in `~/.local/bin`.
- **Reason:** Homebrew no longer builds bottles for macOS on Intel x86_64 (Tier 3). `brew install vice gh` failed: it tried to compile `dart-sdk`, and `gh` failed with `undefined method 'manifest_sha256' for an instance of BottleSpecification`. MacPorts reports "OS platform mismatch" on macOS 26.
- **Build notes:** configure needs the `xa` 6502 assembler (built from xa 2.4.1 source) and `dos2unix` (a small `tr -d '\r'` shim outside the repo). libusb comes from MacPorts via `LIBUSB_CFLAGS`/`LIBUSB_LIBS`. Flags used: `--enable-headlessui --disable-pdf-docs --disable-html-docs --without-pulse --without-alsa --disable-ethernet --disable-catweasel --disable-realdevice --without-libcurl --without-png`.
- **ROMs:** VICE installs its own C64 ROMs under `~/.local/share/vice/C64`. They are used only by the local and CI emulator and are never copied into this repo.
- **CI:** Linux CI will use the distribution's `vice` package instead of this build.

## 2026-11-29: petcat case convention (resolves basic-core Requirement 12.4)

- **Finding:** `petcat -w2` treats lowercase ASCII as unshifted PETSCII letters (`$41`-`$5A`) and matches keywords only in lowercase. Uppercase ASCII becomes shifted letters (`$C1`-`$DA`) and is never tokenized.
- **Evidence:** the input `10 PRINT"HI"` / `20 print"HI"` / `30 print"hi"` produced the bodies `D0 D2 C9 CE D4 22 C8 C9 22`, `99 22 C8 C9 22` and `99 22 48 49 22`.
- **Consequence:** the petcat parity test lowercases every letter of our uppercase MVP text, inside and outside quotes, before writing petcat's input file. The Tokenizer still receives the original uppercase text.

## 2026-11-29: x64sc command-line flags verified (corrected 2026-11-29)

- The installed `x64sc` 3.10 has `-console`, `-silent`, `-warp`, `-limitcycles <n>`, `-autostart <file>`, `-keybuf <string>`, `-binarymonitor`, `-binarymonitoraddress` and `-exitscreenshot <file>`. A headless run that hits its `-limitcycles` limit exits with status 1, not 0.
- `x64sc -help` crashes with a segmentation fault after printing its help text. This is harmless, but scripts must not rely on its exit status.
- **Correction:** this entry first said that a headless run with `-limitcycles 2000000` "exits cleanly with status 0". Task 17.1 found two errors in that. VICE 3.10 segfaults in `log_archdep` (`log.c`) when stdout is not a TTY and log colouring is on, so any run from a script or test must pass `+logcolorize`. With that flag, a `-limitcycles` run exits with status 1. The ROM check below does not use `-limitcycles`; it ends each session with the monitor's `quit`.

## 2026-11-29: petcat parity findings (basic-core Requirement 12.4, Property 22)

- **Invocation:** one `petcat -w2 -o <out.prg> -- <in.lst>` per batch, stdin closed. Each listing line is `<lineNo> <text>` with a single space separator, and the text goes through `toPetcatCase` (lowercase `A`-`Z`, inside and outside quotes). This case rule was re-confirmed: every MVP*Charset character, including `\ [ ] ^ * @ # $ % & ' \* + , - . / ; < = > !`and the digits, gives the same byte as the Tokenizer in normal text and inside quotes. Load_Address is`$0801`and petcat's Link_Pointers equal`assemblePrg`'s. `{...}`escapes cannot occur because`{`and`}` are outside MVP_Charset.
- **Agreements checked by hand:** `go to 10` → `CB 20 A4 20 31 30`; `fort=1` → `81 54 B2 31`; `input#1` → `84 31`; `goto10` → `89 31 30`; `data print:print` → `83 20 50 52 49 4E 54 3A 99`; `rem "a":print` → `8F 20 22 41 22 3A 50 52 49 4E 54`; `"for` (unterminated) → `22 46 4F 52`; `pi` → `50 49` (petcat does not turn `pi` into `$FF`); trailing spaces are kept (`a  ` → `41 20 20`); text that starts with a digit is not merged into the line number (`0 1a` → `31 41`).
- **Excluded pattern 1, leading spaces in the text (line framing, not a petcat divergence):** petcat drops every space between the line number and the text. `20  print` gives `99`, while the Tokenizer gives `20 99` for ` PRINT`. A text of only spaces (`80  `) makes petcat drop line 80 altogether. The C64 ROM does the same when the line is typed (confirmed in `x64sc`, see "ROM confirmation of the petcat parity exclusions" below), and `parseListingLine` removes these spaces too (Req 9.1). The Tokenizer is specified over the framed text and keeps any spaces it is given (Req 3.6), so the parity test hands it text without leading spaces. The parity generator produces none.
- **Excluded pattern 2, `?` outside Quoted_Text, DATA_Tail and REM_Tail (petcat differs from the ROM):** `petcat -w2` never abbreviates `?` to PRINT. `?"hi"` gives `3F 22 48 49 22` (Tokenizer: `99 22 48 49 22`), `a?b` gives `41 3F 42` (Tokenizer: `41 99 42`), and the second `?` of `data ?:?` gives `3F` (Tokenizer: `99`). The ROM crunch routine converts `?` to `$99` outside quotes and DATA/REM tails (Req 3.8, 5.4), so the Tokenizer is unchanged. The generator replaces each such `?` with `!`. `?` inside quotes, DATA tails and REM tails stays in the generator and agrees (`"?"` → `22 3F 22`, `rem ?` → `8F 20 3F`). Req 3.8 outside those regions is covered by Property 2 and the tokenizer unit tests.
- **Excluded pattern 3, `:` inside quotes within a DATA_Tail (petcat differs from the ROM):** petcat ends the DATA tail at any colon, even inside quotes. Found by the parity test (shrunk counterexample `0 DATA":"END" `): petcat gives `83 22 3A 22 80 22 20`, the Tokenizer gives `83 22 3A 22 45 4E 44 22 20`. More probes: `data":"end` → `83 22 3A 22 80`, `data"x:y"end` → `83 22 58 3A 59 22 80`, `data "x"end` → `83 20 22 58 22 45 4E 44` (no colon, so they agree). In the ROM crunch routine (`$A57C`), a `"` branches to the quote-copy loop (`$A5E5`-`$A5F3`) before the DATA-mode test. That loop stores characters up to the closing quote without the colon/DATA check at `$A5D3`, so the DATA flag in `$0F` survives a quoted colon. The Tokenizer follows that behaviour (DATA_Tail definition, Req 3.3) and is unchanged. The generator replaces such a colon with `;`.
- **How the exclusions are applied:** patterns 2 and 3 are found with the Tokenizer's region map (`crunchWithMap`) and replaced by characters that occur in no keyword and delimit no region (`!` for `?`, `;` for `:`), so the rest of the line keeps its regions and bytes. A `?` that follows an odd number of `"` is never replaced, so a Tokenizer that wrongly crunched a quoted `?` would still fail the parity test.
- **Result:** after these exclusions, 13 runs of 25 batches (up to 100 lines each) matched petcat on line count, line numbers, bodies and link pointers. No Tokenizer change was needed.

## 2026-11-29: ROM confirmation of the petcat parity exclusions (basic-core Requirement 12.8)

- **Decision:** the three petcat parity exclusions (Req 12.7) stay as they are, and the Tokenizer is unchanged. On the C64 ROM, cases (b) and (c) match the Tokenizer, so they are petcat divergences. Case (a) is line framing: the ROM, like petcat, discards the spaces after the line number.
- **Emulator:** `x64sc` VICE 3.10 (headless build, see the first entry), with the stock ROMs VICE installs: `kernal-901227-03.bin`, `basic-901226-01.bin`, `chargen-901225-01.bin`. Each case boots a fresh machine with `-default`.
- **Automation:** `x64sc -default +logcolorize -warp +sound -sounddev dummy -remotemonitor -remotemonitoraddress ip4://127.0.0.1:<free port> -keybuf '<lines>\nlist\n'`. `-keybuf` feeds the KERNAL keyboard buffer, so the screen editor and the BASIC line-entry and crunch routines handle each line exactly as if typed. Lowercase ASCII arrives as unshifted PETSCII letters (`$41`-`$5A`) and `\n` as RETURN. Node connects to the text remote monitor and polls `m 0400 07e7` (screen RAM, resuming with `x` after each command) until `READY.` appears below `LIST`. It then reads `m 002b 002e` (TXTTAB/VARTAB), reads the program with `m 0801 <VARTAB-1>`, and sends `quit`. A session takes about 0.75-0.95 s; a 30 s hard timeout kills the emulator on any failure. The harness is `packages/core/test/helpers/x64sc.ts`, and the check is the optional test `packages/core/test/x64sc.rom-divergences.test.ts`. That test skips when `x64sc` is absent, so CI does not need VICE. `REVENANT_X64SC_EVIDENCE=1` prints the evidence below.
- **Comparison:** the "emulator image" is `$0801` (load address) followed by the bytes from `$0801` up to VARTAB. The "Tokenizer image" is `assemblePrg` of `crunch` applied to each line's framed text, the text after the line number with the framing spaces removed (Req 9.1). All bytes are hex.
- **Control, `10 PRINT"HI"` (harness check):** `-keybuf` `10 print"hi"\nlist\n`. Emulator image and Tokenizer image are both `01 08 0b 08 0a 00 99 22 48 49 22 00 00 00`. `LIST` shows `10 PRINT"HI"`.

### (a) Leading spaces between the line number and the text (Req 3.6, 9.1)

- **Input:** `-keybuf` `10  print\n20   a=1\nlist\n` (two spaces after `10`, three after `20`).
- **Emulator image:** `01 08 07 08 0a 00 99 00 0f 08 14 00 41 b2 31 00 00 00`. Line 10 stores body `99`, line 20 stores `41 b2 31`.
- **Tokenizer image of the framed text** (`PRINT`, `A=1`): `01 08 07 08 0a 00 99 00 0f 08 14 00 41 b2 31 00 00 00`, equal to the emulator image.
- **Crunch of the text as typed:** `crunch('  PRINT')` gives `20 20 99` and `crunch('   A=1')` gives `20 20 20 41 b2 31`.
- **`LIST` output:** `10 PRINT`, `20 A=1`.
- **Conclusion:** the ROM line-entry routine discards the spaces between the line number and the text before crunching, as petcat does. `parseListingLine` does the same (Req 9.1). Crunch is specified over the framed text and still copies any spaces it is given (Req 3.6), so `crunch` of the framed text equals the ROM bytes. This exclusion is a line-framing rule, not a petcat-vs-ROM divergence.

### (b) `?` outside Quoted_Text, DATA_Tail and REM_Tail (Req 3.8)

- **Input:** `-keybuf` `10 ?"hi"\n20 a?b\n30 data ?:?\nlist\n`.
- **Emulator image:** `01 08 0b 08 0a 00 99 22 48 49 22 00 13 08 14 00 41 99 42 00 1d 08 1e 00 83 20 3f 3a 99 00 00 00`. Bodies: `99 22 48 49 22`, `41 99 42`, `83 20 3f 3a 99`.
- **Tokenizer image** (`?"HI"`, `A?B`, `DATA ?:?`): identical to the emulator image.
- **`LIST` output:** `10 PRINT"HI"`, `20 APRINTB`, `30 DATA ?:PRINT`.
- **Conclusion:** the ROM crunches `?` to `$99` outside quotes and DATA/REM tails and keeps `$3F` inside the DATA tail, as the Tokenizer does. petcat gives `3F` where the ROM gives `99`, so this is a petcat divergence.

### (c) `:` inside Quoted_Text within a DATA_Tail (Req 3.3)

- **Input:** `-keybuf` `10 data":"end"\n20 data"x:y"end\nlist\n`.
- **Emulator image:** `01 08 0e 08 0a 00 83 22 3a 22 45 4e 44 22 00 1c 08 14 00 83 22 58 3a 59 22 45 4e 44 00 00 00`. Bodies: `83 22 3a 22 45 4e 44 22`, `83 22 58 3a 59 22 45 4e 44`.
- **Tokenizer image** (`DATA":"END"`, `DATA"X:Y"END`): identical to the emulator image.
- **`LIST` output:** `10 DATA":"END"`, `20 DATA"X:Y"END`.
- **Conclusion:** a quoted colon does not end the DATA tail on the ROM, so `END` after it stays as the letters `45 4e 44`, as in the Tokenizer. petcat emits the END token `80` there, so this is a petcat divergence.

## 2026-11-29: steering front-matter format verified (project-foundation Requirement 4.1, 4.3)

- **Decision:** the six files in `.kiro/steering/` keep the front matter written in tasks 1.1-1.3. `product.md`, `tech.md`, `structure.md` and `legal.md` use `inclusion: always`. `testing.md` and `dialect-compute-c64.md` use `inclusion: fileMatch` with an array `fileMatchPattern`. No file uses `manual` or `auto`.
- **Source:** https://kiro.dev/docs/steering/, read on 2026-11-29 (date from `date +%F`). The live page agrees with the research notes in `.kiro/specs/project-foundation/design.md`, so no front matter was changed.
- **Format read from the page (in our words):**
  - Front matter is YAML between `---` lines at the very start of the file.
  - `inclusion: always` loads the file in every interaction. The page names `product.md`, `tech.md` and `structure.md` as foundation files that are included by default.
  - `inclusion: fileMatch` loads the file only when the files being worked on match `fileMatchPattern`. The pattern may be one string (`"components/**/*.tsx"`) or an array of globs (`["**/*.ts", "**/*.tsx"]`).
  - `inclusion: manual` loads the file only when the chat references it as `#<file-name>`. Manual files also appear as slash commands.
  - `inclusion: auto` requires two more fields, `name` (an identifier) and `description` (when to include it). Kiro loads the file when a request matches the description. Auto files also appear as slash commands.
  - The page also notes that custom agents do not load steering automatically and need it listed in their `resources`. No custom agent exists in this repository yet; `crew/` (planned) must add `file://.kiro/steering/**/*.md` if it defines one.
- **Mode per file:**

  | File                     | Mode                                                                          | Reason                                                                                                                           |
  | ------------------------ | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
  | `product.md`             | `always`                                                                      | Product purpose and limits apply to every decision.                                                                              |
  | `tech.md`                | `always`                                                                      | Stack choices apply to all code.                                                                                                 |
  | `structure.md`           | `always`                                                                      | It decides where every new file goes.                                                                                            |
  | `legal.md`               | `always`                                                                      | A legal rule that loads only sometimes can be missed; these rules must apply to every write.                                     |
  | `testing.md`             | `fileMatch`, `["**/*.test.ts", "**/vitest.config.ts", "tools/**", "docs/**"]` | Needed when writing tests, tools or docs (where the "numbers come from scripts" rule applies); not needed for, say, app UI work. |
  | `dialect-compute-c64.md` | `fileMatch`, `["packages/dialects/**", "tools/oracle/**"]`                    | The checksum facts matter only to the dialect and oracle code.                                                                   |

- **Why no `manual` or `auto` file:** each file has either a rule that must always apply or a clear set of paths where it applies. A path glob is deterministic, while `manual` depends on someone remembering to type `#name` and `auto` depends on Kiro matching a description to the request. Either could leave a rule unloaded when it is needed.
- **`.kiro` is not ignored:** `git check-ignore -v .kiro`, `git check-ignore -v .kiro/steering` and `git check-ignore -v .kiro/hooks` each printed nothing (exit status 1, meaning no ignore rule matches), run on 2026-11-29.
- **Evidence:** the first lines of each file in `.kiro/steering/` (front matter as in the table above); the three `git check-ignore -v` commands above; the URL and read date above.

## 2026-11-29: Kiro hook format verified and listing guard hook added (project-foundation Requirement 4.2, 12.1, 12.2)

- **Decision:** `.kiro/hooks/listing-guard.json` defines two command hooks, `PostFileSave` and `PostFileCreate`. Each runs `node --disable-warning=ExperimentalWarning tools/listing-guard/src/cli.ts --hook` with `timeout: 30` and no `matcher`, so the exemptions for `corpus/` and `local/` stay in one place (`tools/listing-guard/src/scan.ts`).
- **Source:** https://kiro.dev/docs/hooks/ (page marked "updated November 15, 2026") and https://kiro.dev/docs/hooks/types/, both read on 2026-11-29 (date from `date +%F`). The exit-code wording is on https://kiro.dev/docs/hooks/actions/, read the same day. The live pages agree with the research notes in `.kiro/specs/project-foundation/design.md`, so the hook file matches the design unchanged.
- **Format read from the pages (in our words):**
  - Each hook file is standalone JSON at `.kiro/hooks/<id>.json` and holds `"version": "v1"` and a `hooks` array. Entries need `name`, `trigger` (PascalCase) and `action` (`{ "type": "command", "command": ... }` or an agent prompt). `description`, `matcher`, `timeout` (seconds, default 60, 0 disables it) and `enabled` are optional. Hooks load automatically when a session starts.
  - For file events, `matcher` is a regex against the file path; with no matcher every event matches.
  - Triggers used: `PostFileSave` (the agent saves or modifies a file) and `PostFileCreate` (the agent creates a file). The types page lists the file triggers for the IDE and CLI V3 only; Kiro Web runs only the prompt, stop, session-start and tool-use triggers.
  - A command action runs in the project root and gets session context as JSON on STDIN. The hooks page says the payload carries the saved file path, but neither page names the field for file events (assumption A5 stands).
  - Exit codes: 0 means success and STDOUT is added to the agent's context. Any other exit code sends STDERR to the agent and tells it the hook returned an error. The guard exits 1 on a finding and 2 on a usage or git error, so both surface to the agent as hook errors.
- **Observed STDIN key:** not observed. In this session (a spec task sub-agent writing files with its own file tools), creating and editing the scratch files showed no hook output on any tool result. The hook file was created during the session, and the docs say hooks activate when a session starts, which may explain it. The in-IDE firing and the real STDIN key are left for the developer to confirm in the IDE; the guard does not depend on a field name, and `tools/listing-guard/test/run.test.ts` covers `--hook` with flat, nested and array payloads.
- **Scratch-file result:**
  - Created `guard-hook-check.md` at the repository root with 10 made-up lines `10 PRINT "TEST" AB` … `100 PRINT "TEST" AB`, edited its last line, and created an ordinary Markdown file `guard-hook-ordinary.md`. No hook output appeared to the agent for any of the three writes.
  - The exact hook command was then run by hand from the repository root with representative payloads (the field names are our guesses, not observed ones):
    - `{"hook_event_name":"PostFileCreate",…,"file_path":"<repo>/guard-hook-check.md"}`: exit 1, STDERR `listing-guard: guard-hook-check.md: listing 10 lines (threshold 10), first at lines 1, 2, 3, 4, 5` followed by the hint line.
    - `{"hook_event_name":"PostFileSave",…,"tool_input":{"path":"guard-hook-ordinary.md"}}`: exit 0, STDOUT `listing-guard: ok, scanned 1 file(s): guard-hook-ordinary.md (from tool_input.path)`. The key path in the success line is `tool_input.path`, the field we supplied.
    - Empty STDIN: the `git status` fallback flagged `guard-hook-check.md` with the same STDERR line and exit 1.
  - Both scratch files were deleted. `ls guard-hook-*` then matched nothing, and `git status --porcelain --untracked-files=all` listed no `guard-hook` file. A final empty-STDIN run exited 0 (`listing-guard: ok, scanned 40 file(s): …`).
- **Evidence:** `.kiro/hooks/listing-guard.json`; the URLs and read date above; the manual runs above, made with `node --disable-warning=ExperimentalWarning tools/listing-guard/src/cli.ts --hook` on 2026-11-29; `git check-ignore -v .kiro/hooks/listing-guard.json` printed nothing (exit 1).

## 2026-11-29: lint uses TypeScript 6.0.x, packages type-check with TypeScript 7 (project-foundation Requirement 7.4)

- **Decision:** the root `package.json` declares the dev dependencies `eslint` `^10.16.0`, `@eslint/js` `^10.0.1`, `typescript-eslint` `^8.74.0` and `typescript` `~6.0.3` (installed 6.0.3). The root `typescript` is there only for the ESLint parser. Each package keeps its own TypeScript 7 (`packages/core` has 7.0.2 installed) for `tsc --noEmit`.
- **Reason:** `npm view typescript-eslint@8.74.0 peerDependencies` (8.74.0 is the current `npm view typescript-eslint version`) prints `{ eslint: '^8.57.0 || ^9.0.0 || ^10.0.0', typescript: '>=4.8.4 <6.1.0' }`. TypeScript 7 is outside that range, and it has no JavaScript compiler API for the parser to call (assumption A3). Re-run on 2026-11-29 with the same output.
- **Lint rules:** `eslint.config.mjs` applies `js.configs.recommended` and the non-type-checked `tseslint.configs.recommended`, so no second type-check runs under TypeScript 6. The type-checked presets would need a TypeScript program from the parser's TypeScript 6, which differs from the TypeScript 7 used by `tsc`. The only rule setting is the one from the design: `@typescript-eslint/no-unused-vars` with `argsIgnorePattern: '^_'` and `varsIgnorePattern: '^_'`, because underscore-prefixed parameters are deliberately unused callback arguments (for example `(_text, index) =>` in `packages/core/test/tokenize.test.ts`). No rule was disabled or tuned when `pnpm lint` was first made to pass (task 2.2).
- **Config helper:** the file uses `defineConfig` from `eslint/config`. The installed `node_modules/typescript-eslint/dist/config-helper.d.ts` marks `tseslint.config` `@deprecated` in favour of ESLint's own `defineConfig()`.
- **Source fix:** the first `pnpm lint` run reported `preserve-caught-error` in `packages/core/test/helpers/x64sc.ts`. The `x64sc session failed` error now passes `{ cause: error }`. The same diff re-wraps two long lines (the `memory` signature and the returned object) with no behaviour change. No `globals` package was needed.
- **Evidence:** `package.json`; `eslint.config.mjs`; `git diff packages/core/test/helpers/x64sc.ts`; the `npm view` commands above.

## 2026-11-29: listing guard thresholds and exemptions (project-foundation Requirements 10, 12.4)

- **Decision:** `tools/listing-guard/src/scan.ts` sets `LISTING_THRESHOLD = 10`, `DUMP_THRESHOLD = 16` and `MIN_BYTES_PER_LINE = 8`. `EXEMPT_ROOTS` is `['corpus', 'local']`: `corpus/` holds the project's own listing and `local/` holds git-ignored private files. `EXCLUSIONS` is empty, because the guard's own tests build their fixtures in memory.
- **Calibration:** a script run on 2026-11-29 over the 69 files from `git ls-files`, applying `isListingLine` and `isByteDumpLine` from `scan.ts` to each line of every non-binary file, found no Listing_Line in any file. The most Byte_Dump_Line lines in one file was 5, in `packages/core/test/prg.test.ts`. This matches the calibration in `.kiro/specs/project-foundation/design.md`. Both thresholds sit well above these counts, while a real type-in listing (dozens of checksummed lines) or a machine-code dump (a few hundred bytes, 40 or more lines of 8) exceeds them.
- **Fallback change:** the `--hook` fallback runs `git status --porcelain --untracked-files=all -z`. Without `--untracked-files=all`, git reports a new untracked directory as one `?? dir/` entry, which is not a regular file, so the files inside it were never scanned. `design.md` was updated to match (`tools/listing-guard/src/run.ts`, the comment above the `git status` arguments).
- **Opt-in git hook:** run `git config core.hooksPath .githooks` once per clone. `.githooks/pre-commit` runs `exec node --disable-warning=ExperimentalWarning tools/listing-guard/src/cli.ts --staged`, so the guard's non-zero exit becomes the hook's exit and blocks the commit. It needs only Node and git. No script runs the `git config` command for you.
- **Evidence:** `tools/listing-guard/src/scan.ts`; `tools/listing-guard/src/run.ts`; `.githooks/pre-commit`; the calibration script above (not kept in the repository).

## 2026-11-29: CI workflow and the headless Kiro review job (project-foundation Requirement 8.7)

- **Decision:** `.github/workflows/ci.yml` runs a `check` job (install, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm guard:listings`) on `push` and `pull_request`, and an advisory `kiro-review` job on `pull_request` only, with `continue-on-error: true`.
- **Action versions:** `actions/checkout@v7`, `pnpm/action-setup@v6` and `actions/setup-node@v7`, the current majors from each action's README read on 2026-11-29. The latest releases on that date, from the GitHub API `releases/latest` endpoint, were v7.0.1, v6.1.1 and v7.1.0. `pnpm/action-setup` is given no `version`, so it reads `packageManager` (`pnpm@10.34.9`). `actions/setup-node` from v6 on needs `cache: pnpm` set explicitly, so the workflow sets it.
- **Kiro CLI headless:** the review step runs `kiro-cli chat --v3 --no-interactive --trust-tools=read_file,grep_search "<read-only review prompt>"` with the `KIRO_API_KEY` secret mapped to the job's `env`. `--v3` names the harness so the run does not depend on the default, and `--trust-tools` trusts only the two read tools the review needs. The CLI is installed with `curl -fsSL https://cli.kiro.dev/install | bash`. Source: https://kiro.dev/docs/cli/headless/, read on 2026-11-29 (date from `date +%F`) and re-read the same day for this entry. The install command also appears on https://kiro.dev/docs/getting-started/installation/.
- **Not yet exercised:** the `kiro-review` job has not run in CI and will not run until a `KIRO_API_KEY` repository secret is added. Without the secret, a skip step prints `KIRO_API_KEY not configured; skipping Kiro review` and the job succeeds. Whether `kiro-cli` is on `PATH` right after the install script on `ubuntu-latest` is unverified.
- **Date correction:** assumption A7 in `.kiro/specs/project-foundation/requirements.md`, and the "Research notes" heading in `design.md`, said the pages were read on 2026-11-30. `date +%F` on this machine printed 2026-11-29 throughout the session, and both files were last modified on 2026-11-29, so both now say 2026-11-29.
- **Evidence:** `.github/workflows/ci.yml`; the URLs and read date above.

## 2026-11-29: crunch timing check moved to the perf project (project-foundation Requirement 9)

- **Decision:** the `crunch performance smoke check` block moved unchanged from `packages/core/test/tokenize.test.ts` to `packages/core/test/perf/crunch.perf.test.ts`: the same 80-character line, 10,000 calls and `toBeLessThan(500)`. The threshold stays at 500 ms. The `perf` project in `packages/core/vitest.config.ts` now sets `fileParallelism: false`, so `crunch.perf.test.ts` and `lint.perf.test.ts` run one at a time, and keeps `sequence: { groupOrder: 1 }`, so they run after every `unit` file.
- **Reason:** the check failed when other tests loaded the CPU. The flake was seen while several sub-agents ran tests at the same time in a Kiro session. No log of the failing run is in the repository, so this is recorded as reported by the developer, not independently verified.
- **Evidence:** `packages/core/test/perf/crunch.perf.test.ts`; `packages/core/vitest.config.ts`; `git diff packages/core/test/tokenize.test.ts` (16 lines removed).
