/**
 * petcat parity for the Corpus_Program (typesetter-corpus Req 13.7, T9):
 * `assemblePrg` of the crunched `corpus/game.bas` lines is byte-identical to
 * the PRG `petcat -w2` builds from the same program in petcat case. The
 * program is read from the repository as a data file; no program text is
 * repeated here.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assemblePrg } from '../src/prg'
import { crunch } from '../src/tokenize'
import {
  PETCAT_TIMEOUT_MS,
  findPetcat,
  runPetcat,
  toPetcatCase,
} from './helpers/petcat'

const CORPUS = new URL('../../../corpus/game.bas', import.meta.url)
const petcatPath = findPetcat()

/**
 * The Program_File's typed lines. The corpus is a Valid_Program, so each
 * line is `<lineNo> <text>` with exactly one separating space.
 */
function corpusLines(): { lineNo: number; text: string; typed: string }[] {
  const typed = readFileSync(CORPUS, 'latin1').split(/\r?\n/)
  if (typed.at(-1) === '') typed.pop()
  return typed.map(line => {
    const match = /^(\d+) (.*)$/.exec(line)
    if (match === null) throw new Error(`not a program line: ${line}`)
    return { lineNo: Number(match[1]), text: match[2]!, typed: line }
  })
}

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ')

const title =
  petcatPath === null
    ? 'corpus petcat parity (skipped: petcat not found on PATH)'
    : 'corpus petcat parity'

describe.skipIf(petcatPath === null)(title, () => {
  it(
    'assemblePrg of the crunched corpus equals the PRG petcat -w2 builds',
    () => {
      const lines = corpusLines()
      const ours = assemblePrg(
        lines.map(l => ({ lineNo: l.lineNo, body: crunch(l.text) })),
      )
      const theirs = runPetcat(
        lines.map(l => toPetcatCase(l.typed)).join('\n'),
        petcatPath,
      )
      expect(hex(ours)).toBe(hex(theirs))
    },
    PETCAT_TIMEOUT_MS * 2,
  )
})
