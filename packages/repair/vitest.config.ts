import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    environment: 'node',
    watch: false,
    // The perf test (Req 13) times a whole-page repair, so it runs in a later
    // group, after every other test file has finished, instead of competing
    // for CPU with the parallel property-test workers. `include` lives in
    // each project because `extends: true` merges arrays.
    // `passWithNoTests` keeps `vitest run` green while the perf project has
    // no files yet (test/perf/ is added by a later task).
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['test/**/*.test.ts'],
          exclude: ['test/perf/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'perf',
          include: ['test/perf/**/*.test.ts'],
          sequence: { groupOrder: 1 },
          // Perf files must not time each other: run them one at a time.
          fileParallelism: false,
        },
      },
    ],
  },
})
