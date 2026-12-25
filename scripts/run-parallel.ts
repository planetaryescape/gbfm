/**
 * Run independent shell commands concurrently and stream grouped output on completion.
 * Usage: bun scripts/run-parallel.ts "label::cmd" "label2::cmd2" ...
 */
const entries = process.argv.slice(2)

if (entries.length === 0) {
  process.stderr.write('Usage: bun scripts/run-parallel.ts "label::command" ...\n')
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

const results = await Promise.all(tasks.map(runTask))

let failed = false

for (const result of results) {
  const status = result.exitCode === 0 ? 'OK' : `FAIL(${result.exitCode})`
  process.stdout.write(`[${result.label}] ${status} (${result.durationMs}ms)\n`)

  if (result.output.length > 0) {
    process.stdout.write(`${result.output}\n`)
  }

  if (result.exitCode !== 0) {
    failed = true
  }
}

if (failed) {
  process.exit(1)
}
