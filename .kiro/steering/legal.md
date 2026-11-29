---
inclusion: always
---

# Legal rules

These rules apply to every file written, generated or committed in this repository.

1. **No real magazine content in the repository.** Type-in listings, scans and articles are copyrighted by their publishers and authors.
2. **`corpus/` and the demo use only `corpus/game.bas`, a listing the project authors itself.** We own it, so we can publish it, test against it and show it.
3. **Never commit the real Automatic Proofreader: not its binary, its DATA or loader listing, a disassembly of it, or any Commodore ROM.** Each is someone else's copyrighted program text or code.
4. **The oracle harness reads the git-ignored `local/proofreader.bas` and skips cleanly when that file is absent.** The private copy stays on the developer's machine, and the test suite still passes on a clean checkout and in CI.
5. **Document algorithms in our own words in `docs/algorithm.md`: describe the behaviour, never paste the code (clean room).** An algorithm is not copyrightable, but a listing that implements it is.
6. **The browser emulator uses free replacement ROMs only, never bundled Commodore ROMs.** The original ROMs are not ours to redistribute.
7. **User scans are processed in the browser; nothing is uploaded unless the user explicitly enables the optional bring-your-own-key vision adapter.** A user's photo of their own magazine is their data, and sending it anywhere needs their consent.
8. **Never add `.kiro` or anything under it to `.gitignore`.** The specs, steering and hooks are part of the submission, and hiding them can disqualify it.
9. **Our own code is MIT, unless a bundled emulator forces copyleft; then the project is GPL-3.0 and the reason is recorded in `docs/licenses.md`.** The licence must be compatible with everything we ship.
10. **No third-party trademarks or copyrighted music in the demo video.** We have no licence to use them.

The listing guard (the `.kiro/hooks/listing-guard.json` hook and `pnpm guard:listings`) blocks accidental commits of listing-like content outside `corpus/` and enforces rules 1–3 mechanically. It is a backstop for these rules, not a permission: content it does not flag can still break them.
