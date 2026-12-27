import { readFileSync } from 'node:fs'

import { createRequestBudget } from './json-agent'
import { createOpenCodeTransport } from './opencode-transport'

try {
  const [approval, promptPath, ...extra] = process.argv.slice(2)

  if (approval !== '--allow-model-usage' || !promptPath || extra.length > 0) {
    throw new Error('Explicit model usage approval and sanitized prompt file required')
  }

  const prompt = readFileSync(promptPath, 'utf8')

  if (Buffer.byteLength(prompt) > 32768) throw new Error('Prompt size limit')
  const budget = createRequestBudget(1)
  budget.consume()

  const text = await createOpenCodeTransport().complete({
    prompt,
    signal: AbortSignal.timeout(30000),
    maxResponseBytes: 16384,
  })

  process.stdout.write(
    `${JSON.stringify({
      evidence: 'provider-compatibility-only',
      model: 'openai/gpt-6.1-sol',
      modelRevision: null,
      requestsUsed: budget.used(),
      responseBytes: Buffer.byteLength(text),
    })}\n`,
  )
} catch {
  process.stderr.write(
    `${JSON.stringify({
      error: 'provider-probe-failed',
      usage:
        'bun --no-env-file tools/tool-call-evals/provider-probe.ts --allow-model-usage <sanitized-prompt.txt>',
    })}\n`,
  )
  process.exitCode = 2
}
