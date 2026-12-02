// Prints the licence of every direct runtime and dev dependency, and of every
// transitive runtime dependency, as a Markdown table read from the installed
// packages, for pasting into docs/licenses.md.
//
// Run from anywhere: node tools/license-report/report.mjs
//
// Plain ESM with no dependencies, so it runs before `pnpm install` has added
// anything and needs no package.json of its own. Because this folder has no
// package.json it is not a workspace package and is never read as a declarer.

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

// The globs of pnpm-workspace.yaml (`packages/*`, `apps/*`, `tools/*`),
// hard-coded so the script needs no YAML parser. Keep the two lists in step.
const WORKSPACE_PARENTS = ['packages', 'apps', 'tools']

// Row kinds, in the order the table prints them. Runtime dependencies ship
// with the apps, so they come first.
const KIND_ORDER = ['runtime', 'transitive', 'dev']

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** Directories that declare dependencies: the root, then each workspace package. */
function declaringDirs() {
  const dirs = [repoRoot]
  for (const parent of WORKSPACE_PARENTS) {
    const parentDir = join(repoRoot, parent)
    if (!existsSync(parentDir)) continue // e.g. apps/ before the first app exists
    const children = readdirSync(parentDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => join(parentDir, entry.name))
      // A folder without a package.json (such as tools/license-report) is not
      // a workspace package.
      .filter(dir => existsSync(join(dir, 'package.json')))
      .sort()
    dirs.push(...children)
  }
  return dirs
}

function declarerName(dir, manifest) {
  if (dir === repoRoot) return `${manifest.name ?? 'root'} (root)`
  return manifest.name ?? relative(repoRoot, dir)
}

/** A workspace package is ours; its licence is the project's own. */
function isWorkspaceDep(name, range) {
  return String(range).startsWith('workspace:') || name.startsWith('@revenant/')
}

/**
 * The directory Node would load `name` from when it is imported by code in
 * `fromDir`: the first `<ancestor>/node_modules/<name>` walking up, with
 * symlinks resolved. Under pnpm that is the package's folder in the
 * `node_modules/.pnpm` store, whose siblings are its own dependencies.
 * Returns `null` when the package is not installed.
 */
function resolvePackageDir(fromDir, name) {
  let dir = fromDir
  for (;;) {
    if (basename(dir) !== 'node_modules') {
      const candidate = join(dir, 'node_modules', name)
      if (existsSync(join(candidate, 'package.json')))
        return realpathSync(candidate)
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/**
 * The `license` field as printed. A string is printed as is. Anything else (an
 * object such as `{ "type": "MIT" }`, or the legacy `licenses` array) is
 * printed as its JSON rather than interpreted.
 */
function licenseOf(manifest) {
  if (typeof manifest.license === 'string') return manifest.license
  if (manifest.license !== undefined) return JSON.stringify(manifest.license)
  if (manifest.licenses !== undefined) return JSON.stringify(manifest.licenses)
  return 'NO LICENSE FIELD'
}

function escapeCell(text) {
  return String(text).replaceAll('|', '\\|')
}

const rows = []

/** Adds a row for `name` as resolved from `fromDir`; returns its folder or null. */
function addRow(fromDir, name, kind, declaredIn) {
  const pkgDir = resolvePackageDir(fromDir, name)
  if (pkgDir === null) {
    rows.push({
      name,
      version: 'NOT INSTALLED',
      license: 'NOT INSTALLED',
      kind,
      declaredIn,
    })
    return null
  }
  const dep = readJson(join(pkgDir, 'package.json'))
  rows.push({
    name,
    version: dep.version ?? 'NO VERSION FIELD',
    license: licenseOf(dep),
    kind,
    declaredIn,
  })
  return { dir: pkgDir, manifest: dep }
}

// Transitive runtime dependencies: walk each runtime dependency's own
// `dependencies`, resolved from its installed folder. A package folder is
// expanded once, so a shared dependency (such as pako) gets one row per
// distinct declarer and the walk terminates on cycles.
const expanded = new Set()
function addTransitive(pkg) {
  if (expanded.has(pkg.dir)) return
  expanded.add(pkg.dir)
  const declaredIn = `${pkg.manifest.name}@${pkg.manifest.version}`
  for (const [name, range] of Object.entries(pkg.manifest.dependencies ?? {})) {
    if (isWorkspaceDep(name, range)) continue
    const child = addRow(pkg.dir, name, 'transitive', declaredIn)
    if (child !== null) addTransitive(child)
  }
}

for (const dir of declaringDirs()) {
  const manifest = readJson(join(dir, 'package.json'))
  const declaredIn = declarerName(dir, manifest)
  for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
    if (isWorkspaceDep(name, range)) continue
    const pkg = addRow(dir, name, 'runtime', declaredIn)
    if (pkg !== null) addTransitive(pkg)
  }
  for (const [name, range] of Object.entries(manifest.devDependencies ?? {})) {
    if (isWorkspaceDep(name, range)) continue
    addRow(dir, name, 'dev', declaredIn)
  }
}

// Plain code-unit comparison, so the order does not depend on the locale.
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const unique = new Map()
for (const row of rows) {
  const line = `| ${[row.name, row.version, row.license, row.kind, row.declaredIn].map(escapeCell).join(' | ')} |`
  unique.set(line, row)
}
const sorted = [...unique.entries()].sort(
  ([lineA, a], [lineB, b]) =>
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    compare(a.name, b.name) ||
    compare(a.declaredIn, b.declaredIn) ||
    compare(lineA, lineB),
)

const lines = [
  '| Package | Version | License | Kind | Declared in |',
  '| --- | --- | --- | --- | --- |',
  ...sorted.map(([line]) => line),
]
process.stdout.write(`${lines.join('\n')}\n`)
