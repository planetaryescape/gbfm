import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { Schema } from 'effect'

/**
 * Fast inner-loop precommit check for agents and local edits:
 * formats and lints only git-changed files and typechecks only affected workspaces
 * (with their transitive workspace dependents) in parallel. Falls back to full `bun precommit`
 * when root config, lockfile, or shared lint plugins change.
 */
const ROOT_FULL_REBUILD_FILES = new Set([
  'package.json',
  'bun.lock',
  'tsconfig.json',
  'tsconfig.base.json',
  '.oxlintrc.json',
  '.oxfmtrc.json',
  'lefthook.yml',
])

const FORMAT_EXTENSIONS = new Set(['.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.json', '.css'])

const LINT_EXTENSIONS = new Set(['.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs'])

const WorkspaceManifest = Schema.Struct({
  name: Schema.optional(Schema.String),
  scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
})

const runCapture = async (cmd: ReadonlyArray<string>): Promise<string> => {
  const proc = Bun.spawn([...cmd], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited])

  return exitCode === 0 ? stdout : ''
}

const runInherit = async (cmd: ReadonlyArray<string>): Promise<number> => {
  const proc = Bun.spawn([...cmd], { stdout: 'inherit', stderr: 'inherit' })

  return proc.exited
}

const workingTreeOnly = process.argv.includes('--working-tree')

const collectChangedFiles = async (): Promise<ReadonlyArray<string>> => {
  const [statusOut, diffOut] = await Promise.all([
    runCapture(['git', 'status', '--porcelain', '-uall']),
    workingTreeOnly
      ? Promise.resolve('')
      : runCapture(['git', 'diff', '--name-only', 'origin/prod...HEAD']),
  ])

  const files = new Set<string>()

  for (const line of statusOut.split('\n')) {
    if (line.length < 4) continue
    const raw = line.slice(3).trim()
    const target = raw.includes(' -> ') ? (raw.split(' -> ')[1] ?? raw) : raw

    if (target.length > 0 && existsSync(target)) files.add(target)
  }

  for (const line of diffOut.split('\n')) {
    const trimmed = line.trim()

    if (trimmed.length > 0 && existsSync(trimmed)) files.add(trimmed)
  }

  return [...files].sort()
}

interface WorkspaceInfo {
  readonly name: string
  readonly dir: string
  readonly deps: ReadonlySet<string>
  readonly hasTypecheck: boolean
}

interface AffectedWorkspaces {
  readonly checkRoot: boolean
  readonly packages: ReadonlyArray<string>
}

const loadWorkspaces = (): ReadonlyArray<WorkspaceInfo> => {
  const workspaces: Array<WorkspaceInfo> = []
  const glob = new Bun.Glob('{apps,packages}/*/package.json')

  for (const manifestPath of glob.scanSync('.')) {
    const dir = path.dirname(manifestPath)

    const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(WorkspaceManifest))(
      readFileSync(manifestPath, 'utf8'),
    )

    if (!manifest.name) continue

    const deps = new Set<string>([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ])

    workspaces.push({
      name: manifest.name,
      dir,
      deps,
      hasTypecheck: Boolean(manifest.scripts?.typecheck),
    })
  }

  return workspaces
}

const resolveAffectedWorkspaces = (
  changedFiles: ReadonlyArray<string>,
  workspaces: ReadonlyArray<WorkspaceInfo>,
): AffectedWorkspaces => {
  const direct = new Set<string>()
  let checkRoot = false

  for (const file of changedFiles) {
    if (file.startsWith('alchemy/') || file === 'alchemy.run.ts' || file === 'cmdz.ts') {
      checkRoot = true
      continue
    }

    const owner = workspaces.find((ws) => file === ws.dir || file.startsWith(`${ws.dir}/`))

    if (owner) direct.add(owner.name)
  }

  const affected = new Set<string>(direct)
  let grew = true

  while (grew) {
    grew = false

    for (const ws of workspaces) {
      if (affected.has(ws.name)) continue

      for (const name of affected) {
        if (ws.deps.has(name)) {
          affected.add(ws.name)
          grew = true
          break
        }
      }
    }
  }

  const packages = workspaces.flatMap((ws) =>
    ws.hasTypecheck && affected.has(ws.name) ? [ws.name] : [],
  )

  return { checkRoot, packages }
}

const changedFiles = await collectChangedFiles()

if (changedFiles.length === 0) {
  process.stdout.write('[precommit:changed] No changed files detected.\n')
  process.exit(0)
}

const needsFullRun = changedFiles.some(
  (file) => ROOT_FULL_REBUILD_FILES.has(file) || file.startsWith('tools/oxlint/'),
)

if (needsFullRun) {
  process.stdout.write('[precommit:changed] Root config changed; running full precommit.\n')
  process.exit(await runInherit(['bun', 'run', 'precommit']))
}

const formatTargets = changedFiles.filter((file) => FORMAT_EXTENSIONS.has(path.extname(file)))

const lintTargets = changedFiles.filter((file) => LINT_EXTENSIONS.has(path.extname(file)))

if (formatTargets.length > 0) {
  const fmtCode = await runInherit([
    'node',
    './node_modules/oxfmt/dist/cli.js',
    ...formatTargets,
    '--write',
    '--no-error-on-unmatched-pattern',
  ])

  if (fmtCode !== 0) process.exit(fmtCode)
}

if (lintTargets.length > 0) {
  const lintCode = await runInherit([
    'bun',
    'run',
    'lint:files',
    ...lintTargets,
    '--fix',
    '--no-error-on-unmatched-pattern',
  ])

  if (lintCode !== 0) process.exit(lintCode)
}

const workspaces = loadWorkspaces()

const { checkRoot, packages } = resolveAffectedWorkspaces(changedFiles, workspaces)

const typecheckTasks: Array<string> = []

if (checkRoot) {
  typecheckTasks.push('root::tsgo --noEmit')
}

for (const pkg of packages) {
  typecheckTasks.push(`${pkg}::bun --filter ${pkg} typecheck`)
}

if (typecheckTasks.length > 0) {
  const tcCode = await runInherit(['bun', 'scripts/run-parallel.ts', ...typecheckTasks])

  if (tcCode !== 0) process.exit(tcCode)
}
