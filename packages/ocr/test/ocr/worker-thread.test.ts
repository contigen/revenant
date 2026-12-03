/**
 * The OCR_Project network guard reaches worker threads (Req 16.2, design
 * VERIFY 3).
 *
 * `setup-network-guard.ts` is a Node `--import` preload of this project. A
 * worker started from a file with no options, as tesseract.js starts its
 * Node worker, must run the preload too: its marker reads `worker` and its
 * `fetch` throws.
 */
import dns from 'node:dns'
import net from 'node:net'
import { Worker } from 'node:worker_threads'
import { describe, expect, it } from 'vitest'
import { NETWORK_GUARD } from './setup-network-guard.ts'

const probe = new URL('./worker-probe.ts', import.meta.url)

function runProbe(): Promise<{ marker: string; fetchThrows: boolean }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(probe)
    worker.once('message', message => {
      resolve(message as { marker: string; fetchThrows: boolean })
      void worker.terminate()
    })
    worker.once('error', reject)
  })
}

describe('OCR_Project network guard', () => {
  it('blocks fetch, sockets and DNS in the test thread', () => {
    expect((globalThis as Record<PropertyKey, unknown>)[NETWORK_GUARD]).toBe(
      'main',
    )
    expect(() => fetch('http://127.0.0.1:9/')).toThrow(/blocked/)
    expect(() => net.connect(9, '127.0.0.1')).toThrow(/blocked/)
    expect(() => dns.lookup('localhost', () => {})).toThrow(/blocked/)
  })

  it('runs in a worker thread started from a file, as tesseract.js starts one', async () => {
    expect(await runProbe()).toEqual({ marker: 'worker', fetchThrows: true })
  })
})
