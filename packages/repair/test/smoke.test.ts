/**
 * Wiring smoke test (Req 1.5): the package resolves its test tooling and
 * both workspace dependencies. A source scan guards Req 1.4: nothing in
 * `src/` imports a `node:` module or reads the clock or a random source.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { crunch } from '@revenant/core'
import { computeC64Proofreader2 } from '@revenant/dialects'
const srcDir = fileURLToPath(new URL('../src/', import.meta.url))
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith('.ts') ? [path] : []
  })
}
describe('@revenant/repair wiring', () => {
  it('resolves fast-check', () => {
    expect(typeof fc.assert).toBe('function')
  })
  it('resolves @revenant/core', () => {
    expect(crunch('PRINT')).toBeInstanceOf(Uint8Array)
  })
  it('resolves @revenant/dialects', () => {
    expect(typeof computeC64Proofreader2.id).toBe('string')
    expect(typeof computeC64Proofreader2.checksum).toBe('function')
  })
})
describe('src/ stays browser-pure (Req 1.4)', () => {
  const files = sourceFiles(srcDir)
  it('finds the source files', () => {
    expect(files.length).toBeGreaterThan(0)
  })
  it.each(files.map(f => [f.slice(srcDir.length), f]))(
    '%s imports no node: module and reads no clock or random source',
    (_name, file) => {
      const text = readFileSync(file, 'utf8')
      expect(text).not.toMatch(/\bfrom\s+['"]node:/)
      expect(text).not.toMatch(/\bimport\s*\(?\s*['"]node:/)
      expect(text).not.toMatch(/\brequire\s*\(\s*['"]node:/)
      expect(text).not.toMatch(/\bMath\.random\b/)
      expect(text).not.toMatch(/\bDate\.now\b/)
      expect(text).not.toMatch(/\bperformance\.now\b/)
      expect(text).not.toMatch(/\bnew\s+Date\s*\(/)
      expect(text).not.toMatch(/\bcrypto\.getRandomValues\b/)
    },
  )
})
