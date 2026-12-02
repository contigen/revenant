# Licences

## Our own code

Revenant's own code is under the MIT licence; see the root [`LICENSE`](../LICENSE) file. The one exception is set out under "Emulator licensing" below.

## Dependencies

Every package named in the `dependencies` or `devDependencies` of the root `package.json` or of a workspace package's `package.json` (`packages/*`, `apps/*`, `tools/*`), plus every transitive runtime dependency of those `dependencies`. Workspace packages (`workspace:*`, `@revenant/*`) are left out because they are our own code. The version and licence are the `version` and `license` fields of each installed `package.json`, found where Node would resolve the package from its declarer (for pnpm, the package's folder in the `node_modules/.pnpm` store), not the ranges in the manifests.

The **Kind** column says how the package is reached: `runtime` is a direct `dependencies` entry and ships with the apps; `transitive` is a `dependencies` entry of a shipped package, named with its version in **Declared in**, and ships too; `dev` is a direct `devDependencies` entry used only to lint, type-check and test. Runtime rows are listed first.

Generated on 2026-12-02 with:

```sh
node tools/license-report/report.mjs
```

| Package | Version | License | Kind | Declared in |
| --- | --- | --- | --- | --- |
| pdf-lib | 1.17.1 | MIT | runtime | @revenant/typesetter |
| @pdf-lib/standard-fonts | 1.0.0 | MIT | transitive | pdf-lib@1.17.1 |
| @pdf-lib/upng | 1.0.1 | MIT | transitive | pdf-lib@1.17.1 |
| pako | 1.0.11 | (MIT AND Zlib) | transitive | @pdf-lib/standard-fonts@1.0.0 |
| pako | 1.0.11 | (MIT AND Zlib) | transitive | @pdf-lib/upng@1.0.1 |
| pako | 1.0.11 | (MIT AND Zlib) | transitive | pdf-lib@1.17.1 |
| tslib | 1.14.1 | 0BSD | transitive | pdf-lib@1.17.1 |
| @eslint/js | 10.0.1 | MIT | dev | revenant (root) |
| @types/node | 24.19.4 | MIT | dev | @revenant/core |
| @types/node | 24.19.4 | MIT | dev | @revenant/dialects |
| @types/node | 24.19.4 | MIT | dev | @revenant/listing-guard |
| @types/node | 24.19.4 | MIT | dev | @revenant/oracle |
| @types/node | 24.19.4 | MIT | dev | @revenant/typesetter |
| eslint | 10.16.0 | MIT | dev | revenant (root) |
| fast-check | 4.11.0 | MIT | dev | @revenant/core |
| fast-check | 4.11.0 | MIT | dev | @revenant/dialects |
| fast-check | 4.11.0 | MIT | dev | @revenant/listing-guard |
| fast-check | 4.11.0 | MIT | dev | @revenant/typesetter |
| parse5 | 8.1.1 | MIT | dev | @revenant/typesetter |
| pdfjs-dist | 6.5.438 | Apache-2.0 | dev | @revenant/typesetter |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/core |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/dialects |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/listing-guard |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/oracle |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/typesetter |
| typescript | 6.0.3 | Apache-2.0 | dev | revenant (root) |
| typescript-eslint | 8.74.0 | MIT | dev | revenant (root) |
| vitest | 5.1.2 | MIT | dev | @revenant/core |
| vitest | 5.1.2 | MIT | dev | @revenant/dialects |
| vitest | 5.1.2 | MIT | dev | @revenant/listing-guard |
| vitest | 5.1.2 | MIT | dev | @revenant/oracle |
| vitest | 5.1.2 | MIT | dev | @revenant/typesetter |

The root `typescript` 6.0.3 is used only by the ESLint parser; the packages type-check with TypeScript 7 (see `.kiro/steering/tech.md`). After any dependency change, rerun the command and replace the table with its output rather than editing it by hand. A dependency missing from `node_modules` is printed as `NOT INSTALLED`.

### Shipped runtime dependencies

`@revenant/typesetter` is the only workspace package with a third-party runtime dependency: `pdf-lib`, which renders the PDF page. Its tree, as read from the installed `package.json` files in the table above, is `pdf-lib` (MIT), `@pdf-lib/standard-fonts` (MIT), `@pdf-lib/upng` (MIT), `pako` (`(MIT AND Zlib)`) and `tslib` (0BSD). MIT, Zlib and 0BSD are permissive licences that are compatible with the MIT project; MIT requires its notice in copies of the code, and Zlib requires its notice to stay in source distributions. `pdfjs-dist` (Apache-2.0) and `parse5` (MIT) are dev dependencies used only by the typesetter's tests to read back the PDF and HTML output, and do not ship.

## Emulator licensing

- The in-browser C64 emulator has not been chosen. Its licence is decided by the browser-emulator spike.
- The VirtualC64 web port is reported as GPL on its project page. This has not been verified here; the browser-emulator spike must verify it.
- If GPL-licensed code ships in the repository, the repository is relicensed under GPL-3.0 and the reason is recorded in this file.

## External tools used locally (not distributed)

VICE (`x64sc` and `petcat`) runs on developer machines for the optional emulator and petcat tests, and CI installs no VICE. No VICE code or binary is in the repository or shipped with either app. VICE is licensed under the GNU General Public License, version 2 or (at the user's option) any later version. Source read on 2026-11-29: the VICE 3.10 source tree used for the local build (see `docs/decisions.md`), `~/src/vicebuild/vice-3.10/COPYING` (GNU General Public License, Version 2, June 1991) and the licence notice in `README` and `src/main.c` of the same tree.

## Material we do not distribute

No Commodore ROM and no Automatic Proofreader material (binary, DATA or loader listing, or disassembly) is distributed in this repository or by either app. The ROMs that VICE installs locally stay under `~/.local/share/vice` and are never copied into the repository. See `.kiro/steering/legal.md`, rules 3 and 6.
