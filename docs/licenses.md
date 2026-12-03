# Licences

## Our own code

Revenant's own code is under the MIT licence; see the root [`LICENSE`](../LICENSE) file. The one exception is set out under "Emulator licensing" below.

## Dependencies

Every package named in the `dependencies` or `devDependencies` of the root `package.json` or of a workspace package's `package.json` (`packages/*`, `apps/*`, `tools/*`), plus every transitive runtime dependency of those `dependencies`. Workspace packages (`workspace:*`, `@revenant/*`) are left out because they are our own code. The version and licence are the `version` and `license` fields of each installed `package.json`, found where Node would resolve the package from its declarer (for pnpm, the package's folder in the `node_modules/.pnpm` store), not the ranges in the manifests.

The **Kind** column says how the package is reached: `runtime` is a direct `dependencies` entry and ships with the apps; `transitive` is a `dependencies` entry of a shipped package, named with its version in **Declared in**, and ships too; `dev` is a direct `devDependencies` entry used only to lint, type-check and test. Runtime rows are listed first.

Generated on 2026-12-03 with:

```sh
node tools/license-report/report.mjs
```

| Package | Version | License | Kind | Declared in |
| --- | --- | --- | --- | --- |
| @napi-rs/canvas | 1.2.1 | MIT | runtime | @revenant/corpus-images |
| @napi-rs/canvas | 1.2.1 | MIT | runtime | @revenant/ocr |
| @tesseract.js-data/eng | 1.0.0 | MIT | runtime | @revenant/ocr |
| pdf-lib | 1.17.1 | MIT | runtime | @revenant/typesetter |
| pdfjs-dist | 6.5.438 | Apache-2.0 | runtime | @revenant/corpus-images |
| tesseract.js | 7.0.0 | Apache-2.0 | runtime | @revenant/ocr |
| @pdf-lib/standard-fonts | 1.0.0 | MIT | transitive | pdf-lib@1.17.1 |
| @pdf-lib/upng | 1.0.1 | MIT | transitive | pdf-lib@1.17.1 |
| bmp-js | 0.1.0 | MIT | transitive | tesseract.js@7.0.0 |
| idb-keyval | 6.3.0 | Apache-2.0 | transitive | tesseract.js@7.0.0 |
| is-url | 1.2.4 | MIT | transitive | tesseract.js@7.0.0 |
| node-fetch | 2.7.0 | MIT | transitive | tesseract.js@7.0.0 |
| opencollective-postinstall | 2.0.3 | MIT | transitive | tesseract.js@7.0.0 |
| pako | 1.0.11 | (MIT AND Zlib) | transitive | @pdf-lib/standard-fonts@1.0.0 |
| pako | 1.0.11 | (MIT AND Zlib) | transitive | @pdf-lib/upng@1.0.1 |
| pako | 1.0.11 | (MIT AND Zlib) | transitive | pdf-lib@1.17.1 |
| regenerator-runtime | 0.13.11 | MIT | transitive | tesseract.js@7.0.0 |
| tesseract.js-core | 7.0.0 | Apache-2.0 | transitive | tesseract.js@7.0.0 |
| tr46 | 0.0.3 | MIT | transitive | whatwg-url@5.0.0 |
| tslib | 1.14.1 | 0BSD | transitive | pdf-lib@1.17.1 |
| wasm-feature-detect | 1.10.1 | Apache-2.0 | transitive | tesseract.js@7.0.0 |
| webidl-conversions | 3.0.1 | BSD-2-Clause | transitive | whatwg-url@5.0.0 |
| whatwg-url | 5.0.0 | MIT | transitive | node-fetch@2.7.0 |
| zlibjs | 0.3.1 | MIT | transitive | tesseract.js@7.0.0 |
| @eslint/js | 10.0.1 | MIT | dev | revenant (root) |
| @types/node | 24.19.4 | MIT | dev | @revenant/cli |
| @types/node | 24.19.4 | MIT | dev | @revenant/core |
| @types/node | 24.19.4 | MIT | dev | @revenant/corpus-images |
| @types/node | 24.19.4 | MIT | dev | @revenant/dialects |
| @types/node | 24.19.4 | MIT | dev | @revenant/listing-guard |
| @types/node | 24.19.4 | MIT | dev | @revenant/ocr |
| @types/node | 24.19.4 | MIT | dev | @revenant/oracle |
| @types/node | 24.19.4 | MIT | dev | @revenant/photo-to-playable |
| @types/node | 24.19.4 | MIT | dev | @revenant/repair |
| @types/node | 24.19.4 | MIT | dev | @revenant/typesetter |
| @types/node | 24.19.4 | MIT | dev | @revenant/typesetter-app |
| eslint | 10.16.0 | MIT | dev | revenant (root) |
| fast-check | 4.11.0 | MIT | dev | @revenant/core |
| fast-check | 4.11.0 | MIT | dev | @revenant/dialects |
| fast-check | 4.11.0 | MIT | dev | @revenant/listing-guard |
| fast-check | 4.11.0 | MIT | dev | @revenant/ocr |
| fast-check | 4.11.0 | MIT | dev | @revenant/repair |
| fast-check | 4.11.0 | MIT | dev | @revenant/typesetter |
| fast-check | 4.11.0 | MIT | dev | @revenant/typesetter-app |
| parse5 | 8.1.1 | MIT | dev | @revenant/typesetter |
| pdfjs-dist | 6.5.438 | Apache-2.0 | dev | @revenant/typesetter |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/cli |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/core |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/corpus-images |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/dialects |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/listing-guard |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/ocr |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/oracle |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/photo-to-playable |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/repair |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/typesetter |
| typescript | 7.0.2 | Apache-2.0 | dev | @revenant/typesetter-app |
| typescript | 6.0.3 | Apache-2.0 | dev | revenant (root) |
| typescript-eslint | 8.74.0 | MIT | dev | revenant (root) |
| vitest | 5.1.2 | MIT | dev | @revenant/cli |
| vitest | 5.1.2 | MIT | dev | @revenant/core |
| vitest | 5.1.2 | MIT | dev | @revenant/corpus-images |
| vitest | 5.1.2 | MIT | dev | @revenant/dialects |
| vitest | 5.1.2 | MIT | dev | @revenant/listing-guard |
| vitest | 5.1.2 | MIT | dev | @revenant/ocr |
| vitest | 5.1.2 | MIT | dev | @revenant/oracle |
| vitest | 5.1.2 | MIT | dev | @revenant/photo-to-playable |
| vitest | 5.1.2 | MIT | dev | @revenant/repair |
| vitest | 5.1.2 | MIT | dev | @revenant/typesetter |
| vitest | 5.1.2 | MIT | dev | @revenant/typesetter-app |

The root `typescript` 6.0.3 is used only by the ESLint parser; the packages type-check with TypeScript 7 (see `.kiro/steering/tech.md`). After any dependency change, rerun the command and replace the table with its output rather than editing it by hand. A dependency missing from `node_modules` is printed as `NOT INSTALLED`.

### Shipped runtime dependencies

The licences below are the `license` fields of the installed `package.json` files in the table above. The licence files quoted were read on 2026-12-03 from the installed packages under `node_modules/.pnpm`. The `runtime` rows declared in `@revenant/corpus-images` belong to a repository tool and do not ship with either app.

#### Typesetter

`@revenant/typesetter` depends on `pdf-lib`, which renders the PDF page. Its tree is `pdf-lib` (MIT), `@pdf-lib/standard-fonts` (MIT), `@pdf-lib/upng` (MIT), `pako` (`(MIT AND Zlib)`) and `tslib` (0BSD). MIT, Zlib and 0BSD are permissive licences that are compatible with the MIT project; MIT requires its notice in copies of the code, and Zlib requires its notice to stay in source distributions.

#### OCR

`@revenant/ocr` depends on `tesseract.js`, `@tesseract.js-data/eng` and `@napi-rs/canvas`.

- **`tesseract.js` 7.0.0, Apache-2.0.** The package holds `LICENSE.md`, the Apache License text headed "Apache License / Version 2.0, January 2004". Its appendix keeps the unfilled template line `Copyright {yyyy} {name of copyright owner}`. The package has no NOTICE file. `dist/worker.min.js.LICENSE.txt` lists the code bundled into the worker: the browser port of Node's `buffer` module (`@license  MIT`), `ieee754` ("BSD-3-Clause License"), `regenerator-runtime` ("license (MIT)") and `zlib.js` ("The MIT License"). `buffer` and `ieee754` exist only inside the bundle, so they have no row in the table.
- **`tesseract.js-core` 7.0.0, Apache-2.0** (transitive, from `tesseract.js@7.0.0`). The package holds `LICENSE`, the same Apache License 2.0 text with the same unfilled copyright line. It has no NOTICE file.
- **`@tesseract.js-data/eng` 1.0.0: MIT on npm, Apache-2.0 upstream.** Its `package.json` says `"license": "MIT"`, with `repository` `https://github.com/naptha/tessdata.git`. The package has no LICENSE, NOTICE or COPYING file. It holds only `package.json`, `README.md`, `index.js` and the two `eng.traineddata.gz` models, and the README says nothing about licensing. Upstream, the GitHub licence API reports `Apache-2.0` for `naptha/tessdata`, and also for `tesseract-ocr/tessdata_best`, of which the `4.0.0_best_int` model we use is the integer form. The `LICENSE` of `tesseract-ocr/tessdata_fast` begins "Apache License / Version 2.0, January 2004". These upstream files were read on 2026-12-03 with `curl` against `api.github.com` and `raw.githubusercontent.com`. We record both statements and treat the model data as Apache-2.0, the stricter of the two.
- **Transitive dependencies of `tesseract.js@7.0.0`**, as the table lists them: `bmp-js` 0.1.0 (MIT), `idb-keyval` 6.3.0 (Apache-2.0), `is-url` 1.2.4 (MIT), `node-fetch` 2.7.0 (MIT), `opencollective-postinstall` 2.0.3 (MIT), `regenerator-runtime` 0.13.11 (MIT), `wasm-feature-detect` 1.10.1 (Apache-2.0) and `zlibjs` 0.3.1 (MIT). `node-fetch` brings `whatwg-url` 5.0.0 (MIT), which brings `tr46` 0.0.3 (MIT) and `webidl-conversions` 3.0.1 (BSD-2-Clause). All of these licences are permissive. None is copyleft, and none lacks a licence field.
- **`@napi-rs/canvas` 1.2.1, MIT.** Its `LICENSE` holds the MIT text ("Copyright (c) 2020 lynweklm@gmail.com"), followed by the BSD-style Chromium licence for the bundled broken-image icon `src/svg_doc/broken_image.png`. It runs in Node only. `@revenant/ocr` loads it from the `@revenant/ocr/node` entry (`packages/ocr/src/node/index.ts`, the Node image codec), which the `repair` CLI of `apps/photo-to-playable` and `tools/corpus-images` import; `tools/corpus-images` also imports it directly to render the page. The browser app does not load it. Its native binary comes from a platform package listed in its `optionalDependencies` (`@napi-rs/canvas-<platform>` 1.2.1), which the report does not walk. On this machine pnpm installed `@napi-rs/canvas-darwin-x64` 1.2.1, whose `license` is `MIT`.

All the OCR licences are compatible with the MIT project.

**What we must do when the hosted app copies the Model_Files.** Apache-2.0 requires a copy of the licence, and of any NOTICE file, to go with every redistributed copy. The hosted app copies the `tesseract.js` worker, the `tesseract.js-core` builds and the eng model into its own static assets, so it must keep the Apache-2.0 licence text beside them:

- `BROWSER_ASSETS` in `packages/ocr/src/tesseract.ts` already copies `tesseract.js/LICENSE.md` and `tesseract.js-core/LICENSE` to `tesseract/licenses/`.
- The eng package has no licence file to copy. The hosted build (the `apps` spec) must add the Apache-2.0 text beside `tesseract/lang/eng.traineddata.gz` itself, for example the upstream tessdata `LICENSE`.
- None of the three packages has a NOTICE file, so there is no NOTICE to carry.
- The MIT and BSD notices of the code bundled into `worker.min.js` are in `dist/worker.min.js.LICENSE.txt`, which must go with the worker.

#### Tools and dev dependencies

`pdfjs-dist` (Apache-2.0) is a runtime dependency of `tools/corpus-images`, a private repository tool that renders `corpus/page.pdf` to PNG. It is also a dev dependency of `@revenant/typesetter`, whose tests read back the PDF with it. `parse5` (MIT) is a typesetter dev dependency used to read back the HTML output. Neither ships in either app.

## Emulator licensing

- The in-browser C64 emulator has not been chosen. Its licence is decided by the browser-emulator spike.
- The VirtualC64 web port is reported as GPL on its project page. This has not been verified here; the browser-emulator spike must verify it.
- If GPL-licensed code ships in the repository, the repository is relicensed under GPL-3.0 and the reason is recorded in this file.

## External tools used locally (not distributed)

VICE (`x64sc` and `petcat`) runs on developer machines for the optional emulator and petcat tests, and CI installs no VICE. No VICE code or binary is in the repository or shipped with either app. VICE is licensed under the GNU General Public License, version 2 or (at the user's option) any later version. Source read on 2026-11-29: the VICE 3.10 source tree used for the local build (see `docs/decisions.md`), `~/src/vicebuild/vice-3.10/COPYING` (GNU General Public License, Version 2, June 1991) and the licence notice in `README` and `src/main.c` of the same tree.

## Material we do not distribute

No Commodore ROM and no Automatic Proofreader material (binary, DATA or loader listing, or disassembly) is distributed in this repository or by either app. The ROMs that VICE installs locally stay under `~/.local/share/vice` and are never copied into the repository. See `.kiro/steering/legal.md`, rules 3 and 6.
