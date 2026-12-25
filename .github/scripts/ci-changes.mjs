#!/usr/bin/env node
/**
 * Fail-open workspace dependency graph change detector for GitHub Actions CI,
 * modeled on pingdotgg/t3code's .github/scripts/ci-changes.cjs.
 *
 * Reads null-delimited changed file paths (--paths <file>) or defaults to running all jobs.
 * Prints GitHub Actions output key=value pairs to stdout.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const ALL_TRUE = {
  test_packages: 'true',
  test_www: 'true',
  tests_d1: 'true',
  build_www: 'true',
  observability_browser: 'true',
  effect_ui_browser: 'true',
}

const emit = (outputs) => {
  for (const [key, value] of Object.entries(outputs)) {
    process.stdout.write(`${key}=${value}\n`)
  }
}

const args = process.argv.slice(2)
const full = args.includes('--full')
const pathsIdx = args.indexOf('--paths')
const pathsFile = pathsIdx >= 0 ? args[pathsIdx + 1] : undefined

if (full || !pathsFile || !existsSync(pathsFile)) {
  emit(ALL_TRUE)
  process.exit(0)
}

const changedFiles = readFileSync(pathsFile, 'utf8')
  .split('\0')
  .map((entry) => entry.trim())
  .filter((entry) => entry.length > 0)

if (changedFiles.length === 0) {
  emit(ALL_TRUE)
  process.exit(0)
}

// Root/shared files that invalidate everything (fail-open).
const GLOBAL_PREFIXES = [
  '.github/actions/setup-bun-workspace/',
  '.github/actions/setup-playwright/',
  'patches/',
  'tools/',
]
const GLOBAL_FILES = new Set([
  'package.json',
  'bun.lock',
  'tsconfig.json',
  'tsconfig.base.json',
  '.nvmrc',
  '.github/workflows/ci.yml',
  '.github/scripts/ci-changes.mjs',
  '.github/actions/ci-changes/action.yml',
])

const isDocOnly = (file) =>
  file.startsWith('docs/') ||
  file.endsWith('.md') ||
  file === '.gitignore' ||
  file === '.releaserc.json' ||
  file === 'AGENTS.md'

if (changedFiles.every(isDocOnly)) {
  emit({
    test_packages: 'false',
    test_www: 'false',
    tests_d1: 'false',
    build_www: 'false',
    observability_browser: 'false',
    effect_ui_browser: 'false',
  })
  process.exit(0)
}

if (
  changedFiles.some(
    (file) => GLOBAL_FILES.has(file) || GLOBAL_PREFIXES.some((prefix) => file.startsWith(prefix)),
  )
) {
  emit(ALL_TRUE)
  process.exit(0)
}

// Build workspace package dependency graph from apps/*/package.json & packages/*/package.json
const workspaces = new Map()
for (const group of ['apps', 'packages']) {
  if (!existsSync(group)) continue
  for (const entry of readdirSync(group)) {
    const manifestPath = path.join(group, entry, 'package.json')
    if (!existsSync(manifestPath)) continue
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (!manifest.name) continue
    const deps = new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ])
    workspaces.set(manifest.name, {
      dir: `${group}/${entry}`,
      deps,
    })
  }
}

const direct = new Set()
let touchedRootAlchemy = false

for (const file of changedFiles) {
  if (isDocOnly(file)) continue
  if (file.startsWith('alchemy/') || file === 'alchemy.run.ts') {
    touchedRootAlchemy = true
    continue
  }
  let matched = false
  for (const [name, info] of workspaces.entries()) {
    if (file === info.dir || file.startsWith(`${info.dir}/`)) {
      direct.add(name)
      matched = true
      break
    }
  }
  if (!matched && !file.startsWith('.github/') && !file.startsWith('scripts/')) {
    // Unknown root file changed: fail open.
    emit(ALL_TRUE)
    process.exit(0)
  }
}

// Propagate reverse workspace dependencies transitively
const affected = new Set(direct)
let grew = true
while (grew) {
  grew = false
  for (const [name, info] of workspaces.entries()) {
    if (affected.has(name)) continue
    for (const dep of affected) {
      if (info.deps.has(dep)) {
        affected.add(name)
        grew = true
        break
      }
    }
  }
}

const wwwAffected = affected.has('@gbfm/www')
const serverAffected = affected.has('@gbfm/server')
const nonWwwPackageAffected =
  touchedRootAlchemy ||
  [...affected].some((name) => name !== '@gbfm/www') ||
  changedFiles.some((file) => file.startsWith('scripts/'))

emit({
  test_packages: nonWwwPackageAffected ? 'true' : 'false',
  test_www: wwwAffected ? 'true' : 'false',
  tests_d1: serverAffected ? 'true' : 'false',
  build_www: wwwAffected ? 'true' : 'false',
  observability_browser: wwwAffected ? 'true' : 'false',
  effect_ui_browser: wwwAffected || serverAffected ? 'true' : 'false',
})
