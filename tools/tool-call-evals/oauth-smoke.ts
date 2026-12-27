import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadCase } from './context'
import { createJsonAgent, createRequestBudget } from './json-agent'
import { createOAuthFixture } from './oauth-fixture'
import { createOpenCodeTransport } from './opencode-transport'
import { runLiveAgent } from './run'
import { parseCase } from './schema'

try {
  if (process.argv.length !== 3 || process.argv[2] !== '--allow-model-usage') {
    throw new Error('Explicit model usage opt-in required')
  }

  const source = fileURLToPath(new URL('./cases/oauth-refresh-500/case.json', import.meta.url))
  const original = loadCase(source)
  const results = fileURLToPath(new URL('./results/', import.meta.url))
  mkdirSync(results, { recursive: true, mode: 0o700 })
  const directory = mkdtempSync(join(results, 'oauth-smoke-'))
  const budget = createRequestBudget(11)
  const adapter = createJsonAgent(createOpenCodeTransport(), budget)
  const summaries = []

  for (const variant of ['baseline', 'revised']) {
    const root = join(directory, variant)
    mkdirSync(root, { mode: 0o700 })

    for (const entry of original.definition.context) {
      if (entry.status === 'available') {
        copyFileSync(join(dirname(source), entry.file), join(root, entry.file))
      }
    }

    const context = [...original.definition.context]

    if (variant === 'revised') {
      const file = 'general-recovery-guidance.txt'
      copyFileSync(join(dirname(source), file), join(root, file))
      context.push({
        kind: 'prompt',
        identity: 'Assistant-drafted general recovery guidance, pending user review',
        revision: '1',
        status: 'available',
        file,
      })
    }

    const definition = parseCase({ ...original.definition, context })
    const casePath = join(root, 'case.json')
    writeFileSync(casePath, JSON.stringify(definition, null, 2), { mode: 0o600 })
    const loaded = loadCase(casePath)
    const fixture = createOAuthFixture()
    const before = budget.used()

    try {
      const result = await runLiveAgent(loaded, adapter, fixture.tools, fixture.observe)
      writeFileSync(join(root, 'trace.json'), JSON.stringify(result.trace, null, 2), {
        mode: 0o600,
      })
      writeFileSync(join(root, 'agent-output.json'), JSON.stringify(result.agentOutput, null, 2), {
        mode: 0o600,
      })
      writeFileSync(join(root, 'report.json'), JSON.stringify(result.report, null, 2), {
        mode: 0o600,
      })
      summaries.push({
        variant,
        status: 'completed',
        requestsUsed: budget.used() - before,
        report: result.report,
        manualReplyReviewRequired: true,
      })
    } catch {
      const failure = {
        variant,
        status: 'run-error',
        requestsUsed: budget.used() - before,
        error: 'agent-run-failed-no-score',
        manualReplyReviewRequired: true,
      }

      writeFileSync(join(root, 'report.json'), JSON.stringify(failure, null, 2), {
        mode: 0o600,
      })
      summaries.push(failure)
    }
  }

  const baseline = summaries.find((summary) => summary.variant === 'baseline')
  let conclusion = 'no-baseline-score-or-no-comparison'

  if (baseline && 'report' in baseline) {
    conclusion = baseline.report.passed
      ? 'baseline-passed-no-failure-reproduced'
      : 'baseline-failed-under-current-fixture-only'
  }

  const summary = {
    experiment: 'observed-current-oauth-fixture-smoke',
    model: adapter.model,
    modelRevision: adapter.modelRevision,
    maxCompletionRequests: 11,
    requestsUsed: budget.used(),
    requestsRemaining: budget.remaining(),
    maxTurnsPerRun: 3,
    wallBudgetMsPerRun: 90000,
    conclusion,
    improvementClaimed: false,
    manualReplyReviewRequired: true,
    artifacts: directory,
    runs: summaries,
  }

  writeFileSync(join(directory, 'summary.json'), JSON.stringify(summary, null, 2), {
    mode: 0o600,
  })
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
  process.exitCode = summaries.every((result) => 'report' in result && result.report.passed) ? 0 : 1
} catch {
  process.stderr.write(
    `${JSON.stringify({
      error: 'oauth-smoke-failed',
      usage: 'bun --no-env-file tools/tool-call-evals/oauth-smoke.ts --allow-model-usage',
    })}\n`,
  )
  process.exitCode = 2
}
