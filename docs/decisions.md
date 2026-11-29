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
