import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// The OCR_Project's network guard, loaded both as a Node preload (so that it
// also runs in tesseract.js's worker thread) and as a Vitest setup file.
const networkGuard = new URL(
  './test/ocr/setup-network-guard.ts',
  import.meta.url,
)

export default defineConfig({
  test: {
    environment: 'node',
    watch: false,
    // The `ocr` project (OCR_Project, Req 1.3) holds the tests that load the
    // real Tesseract model or the canvas codec. They run one file at a time
    // with a long timeout, and skip with a reason when the model or canvas is
    // absent. `include` lives in each project because `extends: true` merges
    // arrays.
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['test/**/*.test.ts'],
          exclude: ['test/ocr/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'ocr',
          include: ['test/ocr/**/*.test.ts'],
          fileParallelism: false,
          testTimeout: 120_000,
          setupFiles: [fileURLToPath(networkGuard)],
          execArgv: [
            '--disable-warning=ExperimentalWarning',
            '--import',
            networkGuard.href,
          ],
        },
      },
    ],
  },
})
