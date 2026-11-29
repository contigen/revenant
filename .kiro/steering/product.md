---
inclusion: always
---

# Product: Revenant

"Bring dead BASIC listings back from the grave."

Revenant photographs a printed 1980s BASIC type-in listing, repairs OCR errors using the per-line checksum codes printed beside each line, and runs the recovered program in a browser emulator.

Built for Kiroween 2026. Hard deadline 4 December 2026; target 3 December 2026.

## Audience

Retro-computing hobbyists, archivists and educators. Revenant is not a mass-market product, and the docs and pitch should not claim otherwise.

## Two apps, one engine

- **App A, Revenant Photo-to-Playable** (`apps/photo-to-playable`): upload or photograph a listing page → lines detected by OCR → each line verified or repaired against its printed checksum code → a person resolves what the checksum cannot → the program is tokenized to a PRG and boots in an embedded emulator.
- **App B, Typesetter** (`apps/typesetter`, planned scope): takes a BASIC program and a dialect and renders a printable type-in listing page with a checksum code on each line. It also produces the project's own corpus listing.
- **Shared engine** (`packages/*`): `core` (types, tokenizer, PRG, lint), `dialects` (checksum algorithms), `ocr` (adapters), `emulator-bridge` (browser WASM emulator and headless VICE), `emulator-mcp` (MCP server over the bridge). Both apps use the same engine; neither app reimplements engine logic.

## Line statuses

Each recovered line has exactly one status, always shown as a text label as well as a colour:

- `VERIFIED` (green): the line's computed checksum matches the printed code.
- `AMBIGUOUS` (amber): several candidate repairs match the printed code; a person picks one.
- `UNRESOLVED` (red): no candidate matches; a person edits the line.

## Demo flow

1. Open the hosted app. No API key or account is needed.
2. Load the bundled sample page (its OCR result is cached) or take a photo of your own page (in-browser OCR runs live).
3. Watch each line get a status; repairs show the before and after text.
4. Resolve the `AMBIGUOUS` and `UNRESOLVED` lines with the keyboard or mouse.
5. Press run: the program is tokenized, linted and booted in the embedded C64 emulator.

## Design direction

Haunted-CRT look: phosphor green and amber on near-black, scanlines, a séance planchette motif. Status is never conveyed by colour alone. Text meets WCAG contrast, every control is keyboard operable, and animation respects `prefers-reduced-motion`.

## Honest limits

- Only dialects with a plugin are supported. The first is the COMPUTE!'s Gazette C64 checksum from February 1986; any other magazine or machine needs its own plugin.
- Poor photos (blur, glare, curved pages, low resolution) defeat OCR, and no checksum fixes text that was never read.
- A checksum code detects an error in a line but does not guarantee a unique repair. A one-byte code matches about 1 in 256 wrong candidates by chance. Lint and the boot test are what turn a checksum match into trust.
- Users bring their own magazine. Revenant ships no magazine pages, listings or scans other than the project's own.
