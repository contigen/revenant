/**
 * Package entry test (Req 1.6, 9.3): the shared types and the runtime API
 * resolve from the package root `@revenant/core` (package self-reference via
 * `exports`), and a sample DialectPlugin can delegate to the generic
 * listing parser and tokenizer. `pnpm typecheck` compiles this file in
 * strict mode.
 */
import { describe, expect, it } from 'vitest'
import {
  crunch,
  detokenize,
  lintOk,
  parseListingLine,
  type Candidate,
  type DialectPlugin,
  type LineResult,
  type LineStatus,
  type ListingLine,
} from '@revenant/core'

const CODE_ALPHABET = 'ABCDEFGHIJKLMNOP'
const CODE_LENGTH = 2

/** Toy checksum for the sample plugin: (lineNo + sum of token bytes) mod 256 as two letters. */
function sampleChecksum(lineNo: number, text: string): string {
  let sum = lineNo
  for (const byte of crunch(text)) sum += byte
  const value = sum % 256
  return `${CODE_ALPHABET[value >> 4]}${CODE_ALPHABET[value & 0x0f]}`
}

const samplePlugin: DialectPlugin = {
  id: 'sample-c64',
  codeAlphabet: CODE_ALPHABET,
  confusionSets: { O: ['0'], '0': ['O'], I: ['1'], '1': ['I'] },
  parseListingLine: (raw) => parseListingLine(raw, CODE_ALPHABET, CODE_LENGTH),
  checksum: sampleChecksum,
  tokenize: (text) => crunch(text),
  emulatorProfile: 'c64',
}

describe('@revenant/core package entry', () => {
  it('runs a sample DialectPlugin built from the public API', () => {
    const parsed = samplePlugin.parseListingLine('10 PRINT "HELLO"  EF')
    expect(parsed).not.toBeNull()
    const line: ListingLine = parsed!
    expect(line).toEqual({ lineNo: 10, text: 'PRINT "HELLO"', code: 'EF' })

    const bytes = samplePlugin.tokenize(line.text)
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(Array.from(bytes)).toEqual([0x99, 0x20, 0x22, 0x48, 0x45, 0x4c, 0x4c, 0x4f, 0x22])
    expect(detokenize(bytes)).toBe(line.text)

    const candidate: Candidate = {
      lineNo: line.lineNo,
      text: line.text,
      code: samplePlugin.checksum(line.lineNo, line.text),
      edits: 0,
      lintOk: lintOk(line.text),
    }
    expect(candidate.lintOk).toBe(true)
    expect(candidate.code).toHaveLength(CODE_LENGTH)

    const status: LineStatus = candidate.code === line.code ? 'VERIFIED' : 'UNRESOLVED'
    const result: LineResult = {
      source: line,
      status,
      candidates: [candidate],
      chosen: candidate,
    }
    expect(result.candidates).toContain(result.chosen)
    expect(['VERIFIED', 'UNRESOLVED']).toContain(result.status)
  })

  it('returns null from the plugin parser for an unparseable line', () => {
    expect(samplePlugin.parseListingLine('PRINT X')).toBeNull()
  })
})
