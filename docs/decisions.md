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

## 2026-11-29: x64sc command-line flags verified

- The installed `x64sc` 3.10 has `-console`, `-silent`, `-warp`, `-limitcycles <n>`, `-autostart <file>`, `-keybuf <string>`, `-binarymonitor`, `-binarymonitoraddress` and `-exitscreenshot <file>`. A headless run with `-limitcycles 2000000` exits cleanly with status 0.
- `x64sc -help` crashes with a segmentation fault after printing its help text. This is harmless, but scripts must not rely on its exit status.

## 2026-11-29: petcat parity findings (basic-core Requirement 12.4, Property 22)

- **Invocation:** one `petcat -w2 -o <out.prg> -- <in.lst>` per batch, stdin closed. Each listing line is `<lineNo> <text>` with a single space separator, and the text goes through `toPetcatCase` (lowercase `A`-`Z`, inside and outside quotes). This case rule was re-confirmed: every MVP*Charset character, including `\ [ ] ^ * @ # $ % & ' \* + , - . / ; < = > !`and the digits, gives the same byte as the Tokenizer in normal text and inside quotes. Load_Address is`$0801`and petcat's Link_Pointers equal`assemblePrg`'s. `{...}`escapes cannot occur because`{`and`}` are outside MVP_Charset.
- **Agreements checked by hand:** `go to 10` → `CB 20 A4 20 31 30`; `fort=1` → `81 54 B2 31`; `input#1` → `84 31`; `goto10` → `89 31 30`; `data print:print` → `83 20 50 52 49 4E 54 3A 99`; `rem "a":print` → `8F 20 22 41 22 3A 50 52 49 4E 54`; `"for` (unterminated) → `22 46 4F 52`; `pi` → `50 49` (petcat does not turn `pi` into `$FF`); trailing spaces are kept (`a  ` → `41 20 20`); text that starts with a digit is not merged into the line number (`0 1a` → `31 41`).
- **Excluded pattern 1, leading spaces in the text (petcat input format):** petcat drops every space between the line number and the text. `20  print` gives `99`, while the Tokenizer gives `20 99` for ` PRINT`. A text of only spaces (`80  `) makes petcat drop line 80 altogether. The C64 screen editor also skips these spaces when a line is typed, but the Tokenizer receives text without the line number and keeps every space (Req 3.6), so this is a framing difference, not a crunch difference. The parity generator removes leading spaces.
- **Excluded pattern 2, `?` outside Quoted_Text, DATA_Tail and REM_Tail (petcat differs from the ROM):** `petcat -w2` never abbreviates `?` to PRINT. `?"hi"` gives `3F 22 48 49 22` (Tokenizer: `99 22 48 49 22`), `a?b` gives `41 3F 42` (Tokenizer: `41 99 42`), and the second `?` of `data ?:?` gives `3F` (Tokenizer: `99`). The ROM crunch routine converts `?` to `$99` outside quotes and DATA/REM tails (Req 3.8, 5.4), so the Tokenizer is unchanged. The generator replaces each such `?` with `!`. `?` inside quotes, DATA tails and REM tails stays in the generator and agrees (`"?"` → `22 3F 22`, `rem ?` → `8F 20 3F`). Req 3.8 outside those regions is covered by Property 2 and the tokenizer unit tests.
- **Excluded pattern 3, `:` inside quotes within a DATA_Tail (petcat differs from the ROM):** petcat ends the DATA tail at any colon, even inside quotes. Found by the parity test (shrunk counterexample `0 DATA":"END" `): petcat gives `83 22 3A 22 80 22 20`, the Tokenizer gives `83 22 3A 22 45 4E 44 22 20`. More probes: `data":"end` → `83 22 3A 22 80`, `data"x:y"end` → `83 22 58 3A 59 22 80`, `data "x"end` → `83 20 22 58 22 45 4E 44` (no colon, so they agree). In the ROM crunch routine (`$A57C`), a `"` branches to the quote-copy loop (`$A5E5`-`$A5F3`) before the DATA-mode test. That loop stores characters up to the closing quote without the colon/DATA check at `$A5D3`, so the DATA flag in `$0F` survives a quoted colon. The Tokenizer follows that behaviour (DATA_Tail definition, Req 3.3) and is unchanged. The generator replaces such a colon with `;`.
- **How the exclusions are applied:** patterns 2 and 3 are found with the Tokenizer's region map (`crunchWithMap`) and replaced by characters that occur in no keyword and delimit no region (`!` for `?`, `;` for `:`), so the rest of the line keeps its regions and bytes. A `?` that follows an odd number of `"` is never replaced, so a Tokenizer that wrongly crunched a quoted `?` would still fail the parity test.
- **Result:** after these exclusions, 13 runs of 25 batches (up to 100 lines each) matched petcat on line count, line numbers, bodies and link pointers. No Tokenizer change was needed.
