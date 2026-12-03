/**
 * Network guard of the OCR_Project (ocr-adapters Req 16.2, design "No
 * network").
 *
 * Replaces `globalThis.fetch`, `net.Socket.prototype.connect`, `dns.lookup`
 * and `dns.promises.lookup` with functions that throw, so any attempt to
 * reach the network fails the test that made it.
 *
 * The file is loaded twice per test process (see `vitest.config.ts`):
 *
 * 1. As a Node `--import` preload in the `ocr` project's `execArgv`. A
 *    worker thread inherits `execArgv`, and Node runs `--import` preloads in
 *    every worker started from a file (checked on Node 24.2.0; a worker
 *    started with `eval: true` does not run them). tesseract.js starts its
 *    Node worker with `new Worker(workerPath)` and no options, so the
 *    guard is in place in that thread before the worker script reads
 *    `global.fetch` (design VERIFY 3). `worker-thread.test.ts` checks it.
 * 2. As the project's Vitest setup file, which runs inside the test
 *    module graph; the global marker makes this second install a no-op.
 *
 * It imports only `node:` modules and uses only erasable syntax, so Node
 * can load it directly with type stripping.
 */
import dns from 'node:dns'
import { syncBuiltinESMExports } from 'node:module'
import net from 'node:net'
import { isMainThread } from 'node:worker_threads'

/** Set on `globalThis` once the guard is installed: `'main'` or `'worker'`. */
export const NETWORK_GUARD = Symbol.for('revenant.ocr.networkGuard')

function blocked(what: string): Error {
  return new Error(`network access is blocked in the OCR test project: ${what}`)
}

/** Installs the guard in the current thread, once. */
export function installNetworkGuard(): void {
  const g = globalThis as Record<PropertyKey, unknown>
  if (g[NETWORK_GUARD] !== undefined) return
  globalThis.fetch = ((input: unknown) => {
    throw blocked(`fetch(${String(input)})`)
  }) as typeof fetch
  net.Socket.prototype.connect = function connect() {
    throw blocked('net.Socket.prototype.connect')
  } as typeof net.Socket.prototype.connect
  dns.lookup = ((hostname: unknown) => {
    throw blocked(`dns.lookup(${String(hostname)})`)
  }) as unknown as typeof dns.lookup
  dns.promises.lookup = ((hostname: unknown) => {
    throw blocked(`dns.promises.lookup(${String(hostname)})`)
  }) as unknown as typeof dns.promises.lookup
  // Make `import { lookup } from 'node:dns'` see the replacement too.
  syncBuiltinESMExports()
  g[NETWORK_GUARD] = isMainThread ? 'main' : 'worker'
}

installNetworkGuard()
