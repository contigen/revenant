import { assemblePrg, crunch } from '@revenant/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  BASIC_START,
  X64scSession,
  decodeScreen,
  findX64sc,
  parseMemoryDump,
  screenCodeToText,
  toKeybuf,
  toPetscii,
} from '../src/x64sc'

describe('x64sc driver pure helpers', () => {
  it('toPetscii maps MVP text to equal bytes and newline to RETURN', () => {
    expect(Array.from(toPetscii('A Z;"\\^_\n'))).toEqual([
      0x41, 0x20, 0x5a, 0x3b, 0x22, 0x5c, 0x5e, 0x5f, 0x0d,
    ])
  })

  it('toPetscii rejects characters outside MVP text', () => {
    expect(() => toPetscii('a')).toThrow(/U\+61/)
    expect(() => toPetscii('`')).toThrow(/U\+60/)
    expect(() => toPetscii('\t')).toThrow(/U\+9/)
  })

  it('toKeybuf lowercases letters and escapes backslash', () => {
    expect(toKeybuf('PRINT"A\\B"')).toBe('print"a\\\\b"')
    expect(() => toKeybuf('\n')).toThrow()
  })

  it('screenCodeToText masks reverse video and names graphics codes', () => {
    expect(screenCodeToText(0x01)).toBe('A')
    expect(screenCodeToText(0x81)).toBe('A')
    expect(screenCodeToText(0x00)).toBe('@')
    expect(screenCodeToText(0x1c)).toBe('£')
    expect(screenCodeToText(0x20)).toBe(' ')
    expect(screenCodeToText(0x31)).toBe('1')
    expect(screenCodeToText(0x40)).toBe('{$40}')
  })

  it('decodeScreen yields 25 right-trimmed rows', () => {
    const ram = new Uint8Array(1000).fill(0x20)
    ram[40] = 0x08
    ram[41] = 0x09
    const rows = decodeScreen(ram)
    expect(rows).toHaveLength(25)
    expect(rows[0]).toBe('')
    expect(rows[1]).toBe('HI')
  })

  it('parseMemoryDump reads hex pairs and ignores the ASCII column', () => {
    const out =
      '(C:$e5d4) >C:0801  0e 08 0a 00  99 20 22 48  49 22 00 00  00 ff ff ff   n..\n(C:$0811) '
    expect(Array.from(parseMemoryDump(out, 0x0803, 0x0806) ?? [])).toEqual([
      0x0a, 0x00, 0x99, 0x20,
    ])
    expect(parseMemoryDump(out, 0x0801, 0x0820)).toBeNull()
  })
})

const x64sc = findX64sc()

describe.skipIf(x64sc === null)(
  `x64sc session primitives${x64sc === null ? ' (skipped: x64sc not found on PATH)' : ''}`,
  () => {
    let session: X64scSession

    beforeAll(async () => {
      session = await X64scSession.start()
    }, 35_000)

    afterAll(async () => {
      await session?.close()
      expect(session?.hasExited ?? true).toBe(true)
    })

    it('boots to READY.', async () => {
      expect(await session.readScreen()).toContain('READY.')
    })

    it('types a direct-mode command at runtime and reads the result', async () => {
      await session.typeText('PRINT 2+2\n')
      const rows = await session.waitForScreen(r => r.includes(' 4'), 5_000)
      expect(rows[rows.indexOf(' 4') - 1]).toBe('PRINT 2+2')
    })

    it('types text longer than the 10-byte keyboard buffer exactly', async () => {
      const line = 'PRINT "AB;C:\\[]^_@";3*4'
      await session.typeText(`${line}\n`)
      const rows = await session.waitForScreen(
        r => r.includes('AB;C:£[]↑←@ 12'),
        5_000,
      )
      expect(rows).toContain(
        line.replace('\\', '£').replace('^', '↑').replace('_', '←'),
      )
    })

    it('writes and reads arbitrary memory', async () => {
      await session.writeMemory(0xc000, Uint8Array.of(1, 2, 3, 0xff))
      expect(Array.from(await session.readMemory(0xc000, 4))).toEqual([
        1, 2, 3, 0xff,
      ])
      // Several write chunks in a row.
      const block = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) & 0xff)
      await session.writeMemory(0xc100, block)
      expect(Array.from(await session.readMemory(0xc100, 300))).toEqual(
        Array.from(block),
      )
    })

    it('installs a tokenized program and RUNs it', async () => {
      const image = assemblePrg([
        { lineNo: 10, body: crunch('PRINT "HI"') },
        { lineNo: 20, body: crunch('PRINT "THERE"') },
      ])
      await session.installBasicProgram(image)
      const body = await session.readMemory(BASIC_START, image.length - 2)
      expect(Array.from(body)).toEqual(Array.from(image.subarray(2)))
      const vartab = await session.readMemory(0x2d, 2)
      expect((vartab[0] ?? 0) | ((vartab[1] ?? 0) << 8)).toBe(
        BASIC_START + image.length - 2,
      )
      await session.typeText('RUN\n')
      const rows = await session.waitForScreen(r => {
        const at = r.lastIndexOf('RUN')
        return at >= 0 && r[at + 1] === 'HI' && r[at + 2] === 'THERE'
      }, 5_000)
      expect(rows).toContain('THERE')
    })

    it('rejects a waitFor that never holds without killing the session', async () => {
      await expect(session.waitFor(() => false, 200)).rejects.toThrow(
        /waitFor timed out/,
      )
      expect(session.hasExited).toBe(false)
    })

    it('reports the VICE version once the emulator has exited', async () => {
      await session.close()
      expect(session.hasExited).toBe(true)
      expect(session.viceVersion).toMatch(/^\d+\.\d+/)
      expect(() => session.resume()).toThrow(/closed/)
    })
  },
)

describe.skipIf(x64sc === null)(
  `x64sc hard session timeout${x64sc === null ? ' (skipped: x64sc not found on PATH)' : ''}`,
  () => {
    it('kills the emulator when the session deadline passes', async () => {
      const session = await X64scSession.start({ timeoutMs: 4_000 })
      try {
        await expect(session.waitFor(() => false)).rejects.toThrow(
          /hard timeout reached|waitFor timed out/,
        )
        // No close() yet: only the hard-timeout SIGKILL can end the process.
        await expect
          .poll(() => session.hasExited, { timeout: 2_000 })
          .toBe(true)
      } finally {
        await session.close()
      }
    }, 10_000)
  },
)
