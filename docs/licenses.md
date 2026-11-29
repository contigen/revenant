# Licences

## Our own code

Revenant's own code is under the MIT licence; see the root [`LICENSE`](../LICENSE) file. The one exception is set out under "Emulator licensing" below.

## Direct dev dependencies

Every package named in the `devDependencies` of the root `package.json` or of a workspace package's `package.json` (`packages/*`, `apps/*`, `tools/*`). The version and licence are the `version` and `license` fields of the installed `<declaring package>/node_modules/<name>/package.json`, not the ranges in the manifests.

Generated on 2026-11-29 with:

```sh
node tools/license-report/report.mjs
```

| Package | Version | License | Declared in |
| --- | --- | --- | --- |
| @eslint/js | 10.0.1 | MIT | revenant (root) |
| @types/node | 24.19.4 | MIT | @revenant/core |
| @types/node | 24.19.4 | MIT | @revenant/listing-guard |
| eslint | 10.16.0 | MIT | revenant (root) |
| fast-check | 4.11.0 | MIT | @revenant/core |
| fast-check | 4.11.0 | MIT | @revenant/listing-guard |
| typescript | 7.0.2 | Apache-2.0 | @revenant/core |
| typescript | 7.0.2 | Apache-2.0 | @revenant/listing-guard |
| typescript | 6.0.3 | Apache-2.0 | revenant (root) |
| typescript-eslint | 8.74.0 | MIT | revenant (root) |
| vitest | 5.1.2 | MIT | @revenant/core |
| vitest | 5.1.2 | MIT | @revenant/listing-guard |

The root `typescript` 6.0.3 is used only by the ESLint parser; the packages type-check with TypeScript 7 (see `.kiro/steering/tech.md`). After any dependency change, rerun the command and replace the table with its output rather than editing it by hand. A dependency missing from `node_modules` is printed as `NOT INSTALLED`.

## Emulator licensing

- The in-browser C64 emulator has not been chosen. Its licence is decided by the browser-emulator spike.
- The VirtualC64 web port is reported as GPL on its project page. This has not been verified here; the browser-emulator spike must verify it.
- If GPL-licensed code ships in the repository, the repository is relicensed under GPL-3.0 and the reason is recorded in this file.

## External tools used locally (not distributed)

VICE (`x64sc` and `petcat`) runs on developer machines for the optional emulator and petcat tests, and CI installs no VICE. No VICE code or binary is in the repository or shipped with either app. VICE is licensed under the GNU General Public License, version 2 or (at the user's option) any later version. Source read on 2026-11-29: the VICE 3.10 source tree used for the local build (see `docs/decisions.md`), `~/src/vicebuild/vice-3.10/COPYING` (GNU General Public License, Version 2, June 1991) and the licence notice in `README` and `src/main.c` of the same tree.

## Material we do not distribute

No Commodore ROM and no Automatic Proofreader material (binary, DATA or loader listing, or disassembly) is distributed in this repository or by either app. The ROMs that VICE installs locally stay under `~/.local/share/vice` and are never copied into the repository. See `.kiro/steering/legal.md`, rules 3 and 6.
