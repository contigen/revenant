---
inclusion: always
---

# Tech stack

## Language, runtime, tooling

- TypeScript everywhere: apps, packages and tools. ESM everywhere (`"type": "module"`).
- Node 24 (`engines.node >=24`; developed on 24.2.0). Tools may run `.ts` files directly with Node's built-in type stripping (`node --disable-warning=ExperimentalWarning <file>.ts`).
- pnpm workspaces, pinned to pnpm 10.34.9 via `packageManager`. Workspace globs: `packages/*`, `apps/*`, `tools/*`.
- Shared compiler settings live in `tsconfig.base.json` (strict, `ESNext` modules, `Bundler` resolution, `verbatimModuleSyntax`, `noUncheckedIndexedAccess`, no emit).
- Root scripts: `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm guard:listings`, `pnpm revenant <command>` (the CLI dispatcher, run with type stripping, no build step; commands `typeset` and `repair`), `pnpm corpus:typeset` (regenerates `corpus/page.html`, `page.pdf` and `truth.json` from `corpus/game.bas`), `pnpm corpus:render` (renders `corpus/page.pdf` to `corpus/synthetic/page-1.png` at 300 DPI with `pdfjs-dist`) and `pnpm corpus:ocr` (runs Tesseract on that render, and on `corpus/photos/*.jpg` when present, into `corpus/ocr/`).
- Code that Node loads directly writes relative imports with the `.ts` extension and uses only erasable syntax (no `enum`, `namespace` or parameter properties); each `tsconfig.json` sets `allowImportingTsExtensions` and `erasableSyntaxOnly`.

## TypeScript split (assumption A3)

- Packages type-check with TypeScript 7 (`typescript ^7.0.2`, `tsc --noEmit`).
- TypeScript 7 has no JavaScript compiler API, and `typescript-eslint` declares a peer range below 6.1. A separate root dev dependency on the newest TypeScript 6.0.x is used only by the ESLint parser.
- Lint uses the non-type-aware `typescript-eslint` recommended rules, so no second type-check runs under TypeScript 6.

## Apps

- Vite with React for `apps/photo-to-playable` and `apps/typesetter`.

## Tests

- Vitest with fast-check. Property-based tests first for pure logic (see `testing.md`).
- Tests that need `petcat` or `x64sc` use `describe.skipIf` and skip with a reason when the tool is absent. CI installs no VICE, so those tests are skipped there.

## OCR

- OCR sits behind an adapter interface in `packages/ocr`.
- Baseline adapter: tesseract.js 7.0.0 (with `tesseract.js-core` 7.0.0), running on the device: in the browser, and in Node for `pnpm revenant repair`.
- Model: the `4.0.0_best_int` eng model from `@tesseract.js-data/eng` 1.0.0. Model and engine come as npm packages; nothing is downloaded at runtime. The worker gets an explicit local `langPath` (plus same-origin `workerPath` and `corePath` in the browser; Node resolves those from `node_modules`) and `cacheMethod: 'none'`.
- Node decodes images with `@napi-rs/canvas` (the Node codec in `@revenant/ocr/node`). Its `loadImage` already applies JPEG EXIF orientation; the codec probes this once and rotates itself only if it does not.
- Optional bring-your-own-key vision adapter, off by default, selected only with `--adapter vision`. It reads `REVENANT_VISION_API_KEY` and `REVENANT_VISION_MODEL` (both required) and `REVENANT_VISION_BASE_URL` (default `https://api.openai.com/v1`). It is the only path that sends an image off the device.
- A caching adapter wraps the others. `corpus/ocr/` holds the cached OCR of the project's own page, so `--adapter cached` and the hosted demo need no engine and no key.
- Repair candidates come from a static confusion map (for example `O`/`0`, `I`/`1`), never from an OCR engine's alternatives list.

## Network

- No network calls by default, at runtime or in tests. Anything that reaches the network is opt-in and named as such; for OCR that is only `--adapter vision`.
- The `ocr` Vitest project in `packages/ocr` loads a network guard (`test/ocr/setup-network-guard.ts`) as a Node `--import` preload and a setup file. It makes `fetch`, socket connects and DNS lookups throw, in the test thread and in tesseract.js's worker thread.

## Emulators

- Node and CI emulator checks use headless VICE `x64sc`.
- The in-browser WASM C64 emulator is chosen by a later spike (licence and free replacement ROMs decide it; see `legal.md`).

## MCP

- MCP servers (`packages/emulator-mcp`) use `@modelcontextprotocol/sdk` with `zod` for input schemas.
