import { availableParallelism } from 'node:os'

/**
 * Run independent shell commands with bounded concurrency and flushed grouped output.
 * Usage: bun scripts/run-parallel.ts "label::cmd" "label2::cmd2" ...
 */
const entries = process.argv.slice(2)

if (entries.length === 0) {
  await Bun.write(Bun.stderr, 'Usage: bun scripts/run-parallel.ts "label::command" ...\n')
  process.exit(1)
}

interface TaskSpec {
  readonly label: string
  readonly command: string
}

interface TaskResult {
  readonly label: string
  readonly exitCode: number
  readonly durationMs: number
  readonly output: string
}

const tasks: Array<TaskSpec> = entries.map((entry) => {
  const separator = entry.indexOf('::')

  if (separator === -1) return { label: entry, command: entry }

  return {
    label: entry.slice(0, separator),
    command: entry.slice(separator + 2),
  }
})

const parseConcurrency = (): number => {
  const raw = process.env.RUN_PARALLEL_CONCURRENCY
  if (raw) {
    const parsed = Number.parseInt(raw, 10)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }

  return Math.max(2, Math.min(6, availableParallelism() - 1))
}

const runTask = async (task: TaskSpec): Promise<TaskResult> => {
  const startedAt = performance.now()

  const proc = Bun.spawn(['bash', '-c', task.command], {
    cwd: process.cwd(),
    env: process.env,
    stdout: 'pipe',
    stderr: 'pipe',
  })

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])

  const output = [stdout.trimEnd(), stderr.trimEnd()].filter((chunk) => chunk.length > 0).join('\n')

  return {
    label: task.label,
    exitCode,
    durationMs: Math.round(performance.now() - startedAt),
    output,
  }
}

const concurrency = Math.min(tasks.length, parseConcurrency())
const results: Array<TaskResult> = Array.from({ length: tasks.length })
let nextIndex = 0

const worker = async (): Promise<void> => {
  while (true) {
    const current = nextIndex
    nextIndex += 1
    const task = tasks[current]
    if (!task) return
    results[current] = await runTask(task)
  }
}

await Promise.all(Array.from({ length: concurrency }, worker))

const orderedResults = [
  ...results.filter((result) => result.exitCode === 0),
  ...results.filter((result) => result.exitCode !== 0),
]

const failedLabels: Array<string> = []

for (const result of orderedResults) {
  const status = result.exitCode === 0 ? 'OK' : `FAIL(${result.exitCode})`
  const header = `[${result.label}] ${status} (${result.durationMs}ms)\n`
  const body = result.output.length > 0 ? `${result.output}\n` : ''
  await Bun.write(Bun.stdout, `${header}${body}`)

  if (result.exitCode !== 0) {
    failedLabels.push(`${result.label}(${result.exitCode})`)
  }
}

if (failedLabels.length > 0) {
  await Bun.write(Bun.stderr, `run-parallel failed: ${failedLabels.join(', ')}\n`)
  process.exit(1)
}
