---
inclusion: fileMatch
fileMatchPattern: ["**/*.test.ts", "**/vitest.config.ts", "tools/**", "docs/**"]
---

# Testing rules

## Writing tests

- **Property-based tests first for pure logic**, written with fast-check and run at least 100 times (`numRuns`). A spec may set a lower count for an expensive differential test and must say why; Property 22 uses 25 because each run starts `petcat`.
- **One property per file** at `test/properties/pNN-<name>.test.ts`, headed `// Feature: <spec>, Property N: <statement>` and followed by a `**Validates: Requirements X.Y**` line.
- **Unit tests for every pure function**, covering specific examples and edge cases. Use real code, not mocks; inject dependencies (as the listing guard's `GuardDeps` does) where I/O must be faked.
- **Tests that need an optional tool or private file skip cleanly when it is absent.** This covers `petcat`, `x64sc` and the oracle's `local/proofreader.bas`. Use `describe.skipIf(<absent>)` with the reason in the title, so Vitest reports the skip and why. The reference is `packages/core/test/properties/p22-petcat-parity.test.ts`, whose title becomes `Property 22: petcat parity (skipped: petcat not found on PATH)`.
- **Wall-clock timing assertions live only in the Perf_Project**: the Vitest project `perf` in `packages/core/vitest.config.ts`, which runs `test/perf/**/*.test.ts` after every other test file. Never assert on time in a `unit` test.

## Reporting numbers

- **Never fabricate results.** Every number in `docs/` (or any other doc) comes from a script or command in this repository that was actually run, and the script or command is cited next to the number.
- **If a measure misses its threshold, report the miss.** Do not round it, reword it or drop it.
- **Never hand-edit evaluation numbers.** Change the code or the data and rerun the script.
- **The evaluation script is deterministic:** fixed seeds, fixed inputs, no network and no clock-dependent output, so a rerun gives the same numbers.
