/**
 * Argument handling, file selection and reporting for the listing guard
 * (Requirement 11). All I/O goes through {@link GuardDeps}, so tests can run
 * {@link runGuard} with fakes; `cli.ts` supplies the real implementations.
 * Uses only erasable TypeScript syntax so Node's type stripping can run it.
 *
 * @packageDocumentation
 */
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { scanText } from './scan.ts'
import type { Finding } from './scan.ts'

/** The I/O the guard needs. Every function is synchronous except `readStdin`. */
export interface GuardDeps {
  /** Repository root; paths are resolved against it and git runs in it. */
  readonly cwd: string
  /** Reads standard input to the end. Called only in `--hook` mode. */
  readonly readStdin: () => Promise<string>
  /** Runs `git` with `args` and returns its stdout. Throws on a non-zero exit. */
  readonly git: (args: readonly string[]) => string
  /** Classifies an absolute path without throwing. */
  readonly stat: (absPath: string) => 'file' | 'other' | 'missing'
  /** Returns at most the first `bytes` bytes of a file. */
  readonly readHead: (absPath: string, bytes: number) => Uint8Array
  /** Returns a file's full text, decoded as UTF-8. */
  readonly readText: (absPath: string) => string
  /** Writes one line to standard output. */
  readonly out: (line: string) => void
  /** Writes one line to standard error. */
  readonly err: (line: string) => void
}

/** Exit status: 0 clean, 1 findings, 2 usage or git error. */
export type GuardStatus = 0 | 1 | 2

/** Bytes inspected for a NUL when deciding that a file is binary (Req 11.5). */
export const BINARY_SNIFF_BYTES = 8192
/** Most matching line numbers reported per finding (Req 11.6). */
export const MAX_REPORTED_LINES = 5
/** Prefix of every line the guard writes. */
const PREFIX = 'listing-guard:'
/** Printed after invalid arguments. */
export const USAGE =
  'usage: listing-guard (<path>... | --staged | --all | --hook)'
/** Printed once after the findings. */
export const HINT = `${PREFIX} listing-shaped or byte-dump content must not be committed outside corpus/ or local/; see .kiro/steering/legal.md`
/** Source label for files taken from the `git status` fallback in `--hook` mode. */
const FROM_GIT_STATUS = 'git status'

const STAGED_ARGS = [
  'diff',
  '--cached',
  '--name-only',
  '--diff-filter=ACMR',
  '-z',
] as const
const ALL_ARGS = ['ls-files', '-z'] as const
// `--untracked-files=all` lists each file inside a new untracked directory;
// without it git reports only `?? dir/`, which is not a regular file.
const STATUS_ARGS = [
  'status',
  '--porcelain',
  '--untracked-files=all',
  '-z',
] as const

type Mode =
  | { readonly kind: 'paths'; readonly paths: readonly string[] }
  | { readonly kind: 'staged' }
  | { readonly kind: 'all' }
  | { readonly kind: 'hook' }

/** One file to scan, with where its path came from (`--hook` mode only). */
interface Target {
  readonly absPath: string
  readonly source?: string
}

/** Thrown internally when a git command fails; turned into exit status 2. */
class GitError extends Error {}

/** Parses argv into exactly one mode, or returns a reason it is invalid. */
function parseArgs(argv: readonly string[]): Mode | string {
  const flags: string[] = []
  const paths: string[] = []
  for (const arg of argv) {
    if (arg.startsWith('-')) {
      if (arg !== '--staged' && arg !== '--all' && arg !== '--hook') {
        return `unknown option ${JSON.stringify(arg)}`
      }
      flags.push(arg)
    } else {
      paths.push(arg)
    }
  }
  const modeCount = flags.length + (paths.length > 0 ? 1 : 0)
  if (modeCount === 0) return 'no mode given'
  if (modeCount > 1)
    return 'give exactly one of: paths, --staged, --all, --hook'
  if (paths.length > 0) return { kind: 'paths', paths }
  if (flags[0] === '--staged') return { kind: 'staged' }
  if (flags[0] === '--all') return { kind: 'all' }
  return { kind: 'hook' }
}

/** Runs git, wrapping any failure in a {@link GitError} that names the command. */
function runGit(deps: GuardDeps, args: readonly string[]): string {
  try {
    return deps.git(args)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new GitError(`git ${args.join(' ')} failed: ${reason.trim()}`)
  }
}

/** Splits NUL-separated git output, dropping empty entries. */
function splitNul(output: string): string[] {
  return output.split('\0').filter(entry => entry.length > 0)
}

/** Whether `absPath` lies strictly inside `root` (not equal to it). */
function isInside(root: string, absPath: string): boolean {
  const rel = relative(root, absPath)
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  )
}

/** Repository-relative path with `/` separators, for scanning and reporting. */
function repoPath(deps: GuardDeps, absPath: string): string {
  return relative(deps.cwd, absPath).split(sep).join('/')
}

/** Depth-first `(keyPath, string)` pairs of every string leaf in a JSON value. */
function stringLeaves(value: unknown): { keyPath: string; value: string }[] {
  const leaves: { keyPath: string; value: string }[] = []
  // An explicit stack, so deeply nested input cannot overflow the call stack.
  const stack: { keyPath: string; value: unknown }[] = [{ keyPath: '', value }]
  while (stack.length > 0) {
    const item = stack.pop()
    if (item === undefined) break
    if (typeof item.value === 'string') {
      leaves.push({
        keyPath: item.keyPath === '' ? '(root)' : item.keyPath,
        value: item.value,
      })
    } else if (Array.isArray(item.value)) {
      for (let i = item.value.length - 1; i >= 0; i--) {
        stack.push({ keyPath: `${item.keyPath}[${i}]`, value: item.value[i] })
      }
    } else if (item.value !== null && typeof item.value === 'object') {
      const entries = Object.entries(item.value)
      for (let i = entries.length - 1; i >= 0; i--) {
        const [key, child] = entries[i] ?? ['', undefined]
        stack.push({
          keyPath: item.keyPath === '' ? key : `${item.keyPath}.${key}`,
          value: child,
        })
      }
    }
  }
  return leaves
}

/** Paths that `git status --porcelain --untracked-files=all -z` reports as modified (`M` in either column) or untracked. */
function modifiedOrUntracked(output: string): string[] {
  const entries = splitNul(output)
  const paths: string[] = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] ?? ''
    const status = entry.slice(0, 2)
    const path = entry.slice(3)
    if (status === '??' || status.includes('M')) paths.push(path)
    // A rename or copy is followed by a separate entry holding the original path.
    if (status.includes('R') || status.includes('C')) i++
  }
  return paths
}

/** Files named by the `--hook` STDIN payload, or the `git status` fallback. */
async function hookTargets(deps: GuardDeps): Promise<Target[]> {
  let payload: unknown
  let parsed = false
  const input = await deps.readStdin()
  if (input.trim() !== '') {
    try {
      payload = JSON.parse(input)
      parsed = true
    } catch {
      // Invalid JSON is not an error: fall back to git status.
    }
  }
  const targets: Target[] = []
  if (parsed) {
    for (const leaf of stringLeaves(payload)) {
      if (leaf.value === '') continue
      const absPath = resolve(deps.cwd, leaf.value)
      if (isInside(deps.cwd, absPath) && deps.stat(absPath) === 'file') {
        targets.push({ absPath, source: leaf.keyPath })
      }
    }
  }
  if (targets.length > 0) return targets
  return modifiedOrUntracked(runGit(deps, STATUS_ARGS)).map(path => ({
    absPath: resolve(deps.cwd, path),
    source: FROM_GIT_STATUS,
  }))
}

/** The files a mode selects, before skipping missing, non-regular and binary files. */
async function selectTargets(mode: Mode, deps: GuardDeps): Promise<Target[]> {
  switch (mode.kind) {
    case 'paths':
      return mode.paths.map(path => ({ absPath: resolve(deps.cwd, path) }))
    case 'staged':
      return splitNul(runGit(deps, STAGED_ARGS)).map(path => ({
        absPath: resolve(deps.cwd, path),
      }))
    case 'all':
      return splitNul(runGit(deps, ALL_ARGS)).map(path => ({
        absPath: resolve(deps.cwd, path),
      }))
    case 'hook':
      return hookTargets(deps)
  }
}

/** Keeps the first target for each absolute path. */
function dedupe(targets: readonly Target[]): Target[] {
  const seen = new Set<string>()
  return targets.filter(target => {
    if (seen.has(target.absPath)) return false
    seen.add(target.absPath)
    return true
  })
}

/** Whether a file should be scanned: it is a regular file with no NUL in its first bytes. */
function isScannable(deps: GuardDeps, absPath: string): boolean {
  if (deps.stat(absPath) !== 'file') return false
  return !deps.readHead(absPath, BINARY_SNIFF_BYTES).includes(0)
}

/** One stderr line for a finding: path, kind, count, threshold, at most 5 line numbers, no content. */
export function formatFinding(path: string, finding: Finding): string {
  const lines = finding.lines.slice(0, MAX_REPORTED_LINES).join(', ')
  return `${PREFIX} ${path}: ${finding.kind} ${finding.count} lines (threshold ${finding.threshold}), first at lines ${lines}`
}

/**
 * Runs the guard. Exactly one mode must be given: one or more paths,
 * `--staged`, `--all` or `--hook`. Selected files that are missing, not
 * regular, or binary (a NUL in the first {@link BINARY_SNIFF_BYTES} bytes) are
 * skipped silently. Findings go to stderr (never line content) followed by
 * {@link HINT}; otherwise one success line goes to stdout.
 *
 * @returns 0 when nothing is flagged, 1 when a finding is reported, 2 for
 *   invalid arguments or a failed git command.
 */
export async function runGuard(
  argv: readonly string[],
  deps: GuardDeps,
): Promise<GuardStatus> {
  const mode = parseArgs(argv)
  if (typeof mode === 'string') {
    deps.err(`${PREFIX} ${mode}`)
    deps.err(USAGE)
    return 2
  }
  let targets: Target[]
  try {
    targets = dedupe(await selectTargets(mode, deps))
  } catch (error) {
    if (!(error instanceof GitError)) throw error
    deps.err(`${PREFIX} ${error.message}`)
    return 2
  }
  const scanned: { path: string; source?: string }[] = []
  let flagged = false
  for (const target of targets) {
    if (!isScannable(deps, target.absPath)) continue
    const path = repoPath(deps, target.absPath)
    scanned.push({ path, source: target.source })
    for (const finding of scanText(path, deps.readText(target.absPath))) {
      deps.err(formatFinding(path, finding))
      flagged = true
    }
  }
  if (flagged) {
    deps.err(HINT)
    return 1
  }
  const summary = `${PREFIX} ok, scanned ${scanned.length} file(s)`
  if (mode.kind === 'hook' && scanned.length > 0) {
    const named = scanned.map(
      file => `${file.path} (from ${file.source ?? FROM_GIT_STATUS})`,
    )
    deps.out(`${summary}: ${named.join(', ')}`)
  } else {
    deps.out(summary)
  }
  return 0
}
