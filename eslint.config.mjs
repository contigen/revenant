// @ts-check
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'

// `tseslint.config` is deprecated in typescript-eslint 8.x in favour of
// ESLint's own `defineConfig`, which takes the same content.
export default defineConfig(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**', 'local/**'],
  },
  js.configs.recommended,
  // Not the type-checked presets: those need a TypeScript program, and the
  // parser's TypeScript (6.0.x) differs from the TypeScript 7 used by `tsc`.
  tseslint.configs.recommended,
  {
    rules: {
      // Underscore-prefixed parameters are deliberately unused callback
      // arguments (e.g. `(_text, index) =>` in tokenize.test.ts).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
)
