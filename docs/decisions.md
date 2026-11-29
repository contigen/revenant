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
