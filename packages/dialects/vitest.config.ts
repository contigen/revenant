import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    environment: 'node',
    watch: false,
    // Package-level tests sit in `test/`; each dialect keeps its own tests in
    // `<dialect-id>/test/` (for example `compute-c64-proofreader-2/test/`).
    // Vitest's default exclude keeps `node_modules` out of this glob.
    include: ['**/test/**/*.test.ts'],
  },
})
