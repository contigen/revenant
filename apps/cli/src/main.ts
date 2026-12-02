/**
 * Process entry of the `pnpm revenant <command>` dispatcher (CLI_Dispatcher).
 * Node runs this file directly with type stripping (Req 2.1, 2.4); the logic
 * lives in `dispatch.ts`.
 *
 * This file is the entry only and is never imported. (`import.meta.main`
 * cannot guard it: on Node 24.2.0 it is `false` for a `.ts` entry run with
 * type stripping.)
 *
 * @packageDocumentation
 */
import { nodeIo, runCli } from './dispatch.ts'

// Setting `exitCode` rather than calling `process.exit` lets Node flush
// stdout and stderr first; on macOS, writes to a pipe are asynchronous.
process.exitCode = await runCli(process.argv.slice(2), nodeIo())
