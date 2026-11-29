---
inclusion: always
---

# Repository structure

`(exists)` means the path is in the repository now; `(planned)` means a spec will create it. Update the tag when a path is created.

```text
revenant/
├── apps/
│   ├── photo-to-playable/     (planned)  App A: photo → verified listing → running program
│   └── typesetter/            (planned)  App B: program + dialect → printable listing with checksums
├── packages/
│   ├── core/                  (exists)   @revenant/core: types, tokenizer, detokenizer, PRG, listing, lint
│   ├── dialects/              (planned)  @revenant/dialects: one folder per checksum dialect
│   ├── ocr/                   (planned)  OCR adapters: tesseract.js, BYO-key vision, cache
│   ├── emulator-bridge/       (planned)  browser WASM emulator and headless VICE behind one API
│   └── emulator-mcp/          (planned)  MCP server over the emulator bridge
├── tools/
│   ├── oracle/                (planned)  checks dialect code against the private local/proofreader.bas
│   ├── listing-guard/         (exists)   flags listing-shaped and byte-dump content outside corpus/ and local/
│   └── license-report/        (exists)   prints the dev-dependency licence table for docs/licenses.md
├── corpus/                    (planned)  the project's own listing only (corpus/game.bas)
├── local/                     (planned)  git-ignored private files; never committed
├── docs/                      (exists)   decisions.md, kiro-log.md, licenses.md (exist); algorithm.md (later)
├── crew/                      (planned)  Kiro Crew setup
├── .github/workflows/ci.yml   (exists)   lint, typecheck, test, listing guard; advisory Kiro review
├── .githooks/pre-commit       (exists)   opt-in listing guard on staged files
└── .kiro/
    ├── specs/                 (exists)   one folder per spec (requirements, design, tasks)
    ├── steering/              (exists)   this file and the other steering files
    └── hooks/                 (exists)   listing-guard.json agent hook
```

## Placement rules

- A new dialect goes in `packages/dialects/<id>/` inside the single `@revenant/dialects` package (assumption A1), so `pnpm-workspace.yaml` needs no new glob. The dialect spec may change this.
- Engine logic lives in `packages/*`. Apps import it and do not reimplement it.
- Repository tooling goes in `tools/<name>/`. A tool with tests or dependencies is a private workspace package; a single dependency-free script (such as `license-report`) needs no `package.json`.
- `corpus/` holds only the project's own listing. No magazine listing, scan or Proofreader material goes there or anywhere else in the repository (see `legal.md`).
- `local/` holds private files (the Proofreader listing, scans, ROM copies). It is listed in `.gitignore`; tests that need it skip when it is absent.
- Tests sit in each package's `test/` folder; property tests in `test/properties/pNN-*.test.ts`; timing checks in `test/perf/`.
- Records of decisions go in `docs/decisions.md` (date, decision, reason, evidence).
- Never add `.kiro` or a path under it to `.gitignore`.

## Opt-in git hook

To run the listing guard before each commit, enable the hooks folder once per clone:

```sh
git config core.hooksPath .githooks
```

No script or task runs this command for you.
