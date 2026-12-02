/**
 * Source scans (Req 1.4, 16.1, 16.2).
 *
 * 1. No file under `packages/ocr/src` outside `src/node/` imports a `node:`
 *    module, `@napi-rs/canvas` or anything under `src/node/`, so the main
 *    entry runs in a browser.
 * 2. In `packages/ocr/src`, `apps/photo-to-playable/src` and
 *    `tools/corpus-images/src`, the strings `fetch(`, `http://` and
 *    `https://` occur only in `packages/ocr/src/vision.ts`, on the line that
 *    declares `DEFAULT_VISION_BASE_URL`, and in comments.
 *
 * Comments are blanked by a small lexer that keeps string, template and
 * regular-expression literals, so a URL inside a string is still seen.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const ocrSrc = join(repoRoot, 'packages/ocr/src')
const ocrNodeDir = join(ocrSrc, 'node')
const visionFile = join(ocrSrc, 'vision.ts')
const NETWORK_DIRS = [
  ocrSrc,
  join(repoRoot, 'apps/photo-to-playable/src'),
  join(repoRoot, 'tools/corpus-images/src'),
]
const SOURCE_FILE = /\.(?:[cm]?[jt]s|tsx|jsx)$/

/** Every source file under `dir`, as absolute paths; none when it is absent. */
function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter(name => SOURCE_FILE.test(name))
    .map(name => join(dir, name))
    .sort()
}

/** Whether a `/` at this point starts a regular expression, not a division. */
function regexCanStart(code: string, i: number): boolean {
  let j = i - 1
  while (j >= 0 && /\s/.test(code[j]!)) j--
  if (j < 0) return true
  const prev = code[j]!
  if ('(,=:[!&|?{};+-*%<>~^'.includes(prev)) return true
  const word = /[A-Za-z_$]+$/.exec(code.slice(0, j + 1))?.[0]
  return word !== undefined && /^(?:return|typeof|case|do|else|in|of|void|yield|await)$/.test(word)
}

/**
 * Replaces every comment with spaces, keeping line breaks so line numbers
 * stay the same. String, template and regular-expression literals are kept.
 * Template `${…}` expressions are treated as part of the template; a nested
 * backtick inside one would end it early, which no scanned file does.
 */
function stripComments(code: string): string {
  let out = ''
  let i = 0
  const blank = (s: string): string => s.replace(/[^\n]/g, ' ')
  while (i < code.length) {
    const c = code[i]!
    const next = code[i + 1]
    if (c === '/' && next === '/') {
      const end = code.indexOf('\n', i)
      const stop = end === -1 ? code.length : end
      out += blank(code.slice(i, stop))
      i = stop
    } else if (c === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2)
      const stop = end === -1 ? code.length : end + 2
      out += blank(code.slice(i, stop))
      i = stop
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      while (j < code.length && code[j] !== c) {
        if (code[j] === '\\') j++
        else if (c !== '`' && code[j] === '\n') break
        j++
      }
      out += code.slice(i, j + 1)
      i = j + 1
    } else if (c === '/' && regexCanStart(code, i)) {
      let j = i + 1
      let inClass = false
      while (j < code.length && code[j] !== '\n') {
        const d = code[j]
        if (d === '\\') j++
        else if (d === '[') inClass = true
        else if (d === ']') inClass = false
        else if (d === '/' && !inClass) break
        j++
      }
      out += code.slice(i, j + 1)
      i = j + 1
    } else {
      out += c
      i++
    }
  }
  return out
}

const IMPORT_PATTERNS = [
  /\b(?:import|export)\b[^'"`;]*?\bfrom\s*(['"])([^'"]+)\1/g,
  /\bimport\s*(['"])([^'"]+)\1/g,
  /\bimport\s*\(\s*(['"])([^'"]+)\1/g,
  /\brequire\s*\(\s*(['"])([^'"]+)\1/g,
]

/** The module specifiers a source imports, in comment-free code. */
function importSpecifiers(code: string): string[] {
  const stripped = stripComments(code)
  return IMPORT_PATTERNS.flatMap(pattern =>
    [...stripped.matchAll(pattern)].map(match => match[2]!),
  )
}

/** Why an import breaks browser safety, or `null` when it does not. */
function forbiddenImport(file: string, specifier: string): string | null {
  if (specifier.startsWith('node:')) return 'imports a node: module'
  if (specifier === '@napi-rs/canvas' || specifier.startsWith('@napi-rs/canvas/'))
    return 'imports @napi-rs/canvas'
  if (specifier === '@revenant/ocr/node') return 'imports the Node entry'
  if (specifier.startsWith('.')) {
    const target = resolve(dirname(file), specifier)
    if (target === ocrNodeDir || target.startsWith(ocrNodeDir + sep))
      return 'imports from src/node/'
  }
  return null
}

const NETWORK_STRINGS = [/\bfetch\s*\(/, /http:\/\//, /https:\/\//]

/** Network strings outside comments, as `line N: text`, ignoring the allowed line. */
function networkHits(code: string): string[] {
  return stripComments(code)
    .split('\n')
    .flatMap((line, i) =>
      NETWORK_STRINGS.some(pattern => pattern.test(line)) &&
      !/\bDEFAULT_VISION_BASE_URL\s*(?::[^=]*)?=/.test(line)
        ? [`line ${i + 1}: ${line.trim()}`]
        : [],
    )
}

describe('the lexer and matchers find what they look for', () => {
  it('sees imports in code, not in comments', () => {
    const code = [
      "// import a from 'node:fs'",
      "/* import b from 'node:path' */",
      "import type { C } from './node/c.ts'",
      "import {",
      "  d,",
      "} from 'node:os'",
      "const e = await import('@napi-rs/canvas')",
      "const s = '// not a comment'",
      'const r = /["\']/g',
      "import 'node:zlib'",
    ].join('\n')
    expect(importSpecifiers(code)).toEqual([
      './node/c.ts',
      'node:os',
      'node:zlib',
      '@napi-rs/canvas',
    ])
  })
  it('sees network strings in code and strings, not in comments', () => {
    const code = [
      '// fetch(https://example.invalid)',
      'const t = `http://example.invalid/${path}`',
      "const u = 'https://example.invalid'",
      'await fetch (u)',
      "export const DEFAULT_VISION_BASE_URL = 'https://example.invalid/v1'",
      'const x = a / b // http://example.invalid',
    ].join('\n')
    expect(networkHits(`/*\n${code}\n*/`)).toEqual([])
    expect(networkHits(code)).toEqual([
      'line 2: const t = `http://example.invalid/${path}`',
      "line 3: const u = 'https://example.invalid'",
      'line 4: await fetch (u)',
    ])
  })
})

describe('the main entry is browser-safe (Req 1.4)', () => {
  const files = sourceFiles(ocrSrc).filter(
    file => !file.startsWith(ocrNodeDir + sep),
  )
  it('scans at least the entry point and the contract', () => {
    const names = files.map(file => relative(ocrSrc, file))
    expect(names).toContain('index.ts')
    expect(names).toContain('types.ts')
  })
  it.each(files.map(file => [relative(repoRoot, file), file]))(
    '%s imports no node:, @napi-rs/canvas or src/node/ module',
    (_name, file) => {
      const problems = importSpecifiers(readFileSync(file, 'utf8')).flatMap(
        specifier => {
          const why = forbiddenImport(file, specifier)
          return why === null ? [] : [`${why}: ${specifier}`]
        },
      )
      expect(problems).toEqual([])
    },
  )
})

describe('network strings appear only where allowed (Req 16.1, 16.2)', () => {
  const files = NETWORK_DIRS.flatMap(sourceFiles).filter(
    file => file !== visionFile,
  )
  it('scans at least the OCR package', () => {
    expect(files.length).toBeGreaterThan(0)
  })
  it.each(files.map(file => [relative(repoRoot, file), file]))(
    '%s has no fetch( or http(s):// outside comments',
    (_name, file) => {
      expect(networkHits(readFileSync(file, 'utf8'))).toEqual([])
    },
  )
})
