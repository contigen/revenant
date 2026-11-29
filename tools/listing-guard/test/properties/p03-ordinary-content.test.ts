// Feature: project-foundation, Property 3: Ordinary TypeScript and Markdown are never flagged
//
// For any non-exempt path and any text of 0–300 `ordinaryLine` lines joined
// by `\n` or `\r\n`, `scanText(path, text)` returns an empty list. This
// includes lists of 8 or more integers whose values exceed 255 and byte
// arrays shorter than 8 values.
//
// **Validates: Requirements 10.3, 10.5**
// - 10.3: no finding while both counts stay below their thresholds.
// - 10.5: a comma run of values above 255 is not a Byte_Dump_Line.
//
// An example-based check also scans every tracked `.ts` and `.md` file in
// the repository, so "ordinary" is anchored in real content as well as in
// the generator.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { scanText } from '../../src/scan.ts'
import { nonExemptPath, ordinaryLine } from '../arbitraries.ts'

/** Repository root: test/properties → test → listing-guard → tools → root. */
const REPO_ROOT = resolve(import.meta.dirname, '../../../..')

/** `.git` is a directory in a clone and a file in a worktree. */
const IN_GIT_CHECKOUT = existsSync(join(REPO_ROOT, '.git'))

/** Tracked `.ts` and `.md` files that exist in the working tree. */
function trackedSourceFiles(): string[] {
  const out = execFileSync('git', ['ls-files', '-z', '--', '*.ts', '*.md'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
  return out
    .split('\0')
    .filter(path => path !== '' && existsSync(join(REPO_ROOT, path)))
}

describe('Property 3: ordinary TypeScript and Markdown are never flagged', () => {
  it('scanText returns [] for 0–300 ordinary lines joined by \\n or \\r\\n', () => {
    fc.assert(
      fc.property(
        nonExemptPath,
        fc.array(ordinaryLine, { minLength: 0, maxLength: 300 }),
        fc.constantFrom('\n', '\r\n'),
        (path, lines, eol) => {
          expect(scanText(path, lines.join(eol))).toEqual([])
        },
      ),
      { numRuns: 200 },
    )
  })

  it.skipIf(!IN_GIT_CHECKOUT)(
    `scanText returns [] for every tracked .ts and .md file in the repository${IN_GIT_CHECKOUT ? '' : ' (skipped: not a git checkout)'}`,
    () => {
      const files = trackedSourceFiles()
      expect(files.length).toBeGreaterThan(0)
      const flagged = files
        .map(path => ({
          path,
          findings: scanText(path, readFileSync(join(REPO_ROOT, path), 'utf8')),
        }))
        .filter(({ findings }) => findings.length > 0)
      expect(flagged).toEqual([])
    },
  )
})
