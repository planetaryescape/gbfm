import { readFileSync } from 'node:fs'

import { loadCase } from './context'
import { grade } from './grade'
import { runSeam } from './run'
import { parseTrace } from './schema'

try {
  const [mode, casePath, tracePath, ...extra] = process.argv.slice(2)

  if (!casePath || extra.length > 0 || (mode !== 'seam' && mode !== 'grade')) {
    throw new Error('Expected seam <case.json> or grade <case.json> <trace.json>')
  }

  const loaded = loadCase(casePath)

  if (mode === 'seam' && tracePath) throw new Error('Seam mode takes no trace')

  if (mode === 'grade' && (!tracePath || loaded.definition.lane !== 'agent')) {
    throw new Error('Grade mode requires an agent case and trace')
  }

  const report =
    mode === 'seam'
      ? runSeam(loaded)
      : grade(loaded, parseTrace(JSON.parse(readFileSync(tracePath ?? '', 'utf8'))))

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  process.exitCode = report.passed ? 0 : 1
} catch {
  process.stderr.write(
    `${JSON.stringify({
      error: 'invalid-eval-input',
      usage:
        'bun --no-env-file tools/tool-call-evals/cli.ts seam <case.json> | grade <case.json> <trace.json>',
    })}\n`,
  )
  process.exitCode = 2
}
