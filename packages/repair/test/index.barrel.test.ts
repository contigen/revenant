/**
 * Checks on the `@revenant/repair` barrel (Req 2.1–2.4): every public value
 * is re-exported, module-internal helpers are not, the key input types have
 * their contract shape, and Node loads the package by name with type
 * stripping alone (no build step).
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, expectTypeOf, it } from 'vitest'
import * as repair from '../src/index.ts'
import type { RawLine, RepairOptions } from '../src/index.ts'

const RUNTIME_EXPORTS = [
  'DEFAULT_MAX_CANDIDATES',
  'DEFAULT_MAX_EDITS',
  'DEFAULT_NOISE_PROFILE',
  'MAX_EDITS_LIMIT',
  'RepairInputError',
  'RepairOptionsError',
  'RepairSelectionError',
  'chooseCandidate',
  'editLine',
  'excludeLine',
  'exportable',
  'formatRawLine',
  'injectNoise',
  'parseBootFailure',
  'reopenFromBootFailure',
  'repairLine',
  'repairPage',
  'splitRawLine',
] as const

const packageDir = fileURLToPath(new URL('..', import.meta.url))

describe('index barrel', () => {
  it('re-exports the public functions and error classes', () => {
    const callables = RUNTIME_EXPORTS.filter(
      name => !/^[A-Z_]+$/.test(name),
    )
    for (const name of callables) {
      expect(typeof repair[name], name).toBe('function')
    }
    for (const ErrorClass of [
      repair.RepairInputError,
      repair.RepairOptionsError,
      repair.RepairSelectionError,
    ]) {
      expect(ErrorClass.prototype, ErrorClass.name).toBeInstanceOf(Error)
    }
  })

  it('re-exports the default constants (Req 2.3, 2.4)', () => {
    expect(repair.DEFAULT_MAX_EDITS).toBe(4)
    expect(repair.DEFAULT_MAX_CANDIDATES).toBe(50_000)
    expect(repair.MAX_EDITS_LIMIT).toBe(8)
    expect(repair.DEFAULT_NOISE_PROFILE.maxSubstitutions).toBe(3)
    expect(Object.isFrozen(repair.DEFAULT_NOISE_PROFILE)).toBe(true)
  })

  it('exposes exactly the public values', () => {
    expect(Object.keys(repair).sort()).toEqual([...RUNTIME_EXPORTS].sort())
  })

  it('does not expose internal helpers', () => {
    for (const name of [
      'searchLine',
      'codeLength',
      'pagePass',
      'settlePage',
      'compareCandidates',
      'levenshtein',
    ]) {
      expect(name in repair, name).toBe(false)
    }
  })

  it('keeps the input types in their contract shape (Req 2.2, 2.3)', () => {
    expectTypeOf<RawLine>().toEqualTypeOf<{
      readonly text: string
      readonly confidence?: readonly number[]
    }>()
    expectTypeOf<RepairOptions>().toEqualTypeOf<{
      readonly maxEdits?: number
      readonly maxCandidates?: number
      readonly confidenceThreshold?: number
    }>()
  })

  it('loads by package name under Node type stripping', () => {
    const script =
      "import('@revenant/repair').then(m => console.log(Object.keys(m).sort().join(',')))"
    const result = spawnSync(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        '--input-type=module',
        '-e',
        script,
      ],
      { cwd: packageDir, encoding: 'utf8' },
    )
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe([...RUNTIME_EXPORTS].sort().join(','))
  })
})
