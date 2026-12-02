import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    environment: 'node',
    watch: false,
    // The `ocr` project (OCR_Project, Req 1.3) holds the tests that load the
    // real Tesseract model or the canvas codec. They run one file at a time
    // with a long timeout, and skip with a reason when the model or canvas is
    // absent. `include` lives in each project because `extends: true` merges
    // arrays. The `ocr` project is empty until those tests land; Vitest only
    // fails on no test files when every project is empty, and `unit` has one.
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
        },
      },
    ],
  },
})
