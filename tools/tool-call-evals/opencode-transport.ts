import { spawn } from 'node:child_process'

import { Schema } from 'effect'

import type { CompletionTransport } from './json-agent'

const Response = Schema.Struct({ data: Schema.Struct({ text: Schema.String }) })

const invokeCli: CompletionTransport['complete'] = async (input) => {
  if (input.signal.aborted) throw new Error('provider-cancelled')

  return new Promise((resolve, reject) => {
    const child = spawn(
      'opencode',
      [
        'api',
        'POST',
        '/api/experimental/generate/text',
        '--data',
        JSON.stringify({
          prompt: input.prompt,
          model: { providerID: 'openai', id: 'gpt-6.1-sol' },
        }),
      ],
      { stdio: ['ignore', 'pipe', 'ignore'], shell: false },
    )

    const chunks: Array<Buffer> = []
    let bytes = 0
    let failure: Error | undefined

    const stop = (reason: string) => {
      failure ??= new Error(reason)
      child.kill('SIGKILL')
    }

    const abort = () => stop('provider-cancelled')
    input.signal.addEventListener('abort', abort, { once: true })

    if (input.signal.aborted) abort()

    if (!child.stdout) {
      stop('provider-cli-unavailable')
    } else {
      child.stdout.on('data', (chunk: Buffer) => {
        bytes += chunk.byteLength

        if (bytes > input.maxResponseBytes) {
          stop('provider-response-size-limit')

          return
        }

        chunks.push(chunk)
      })
    }

    child.on('error', () => {
      failure ??= new Error('provider-cli-unavailable')
    })
    child.on('close', (code) => {
      input.signal.removeEventListener('abort', abort)

      if (failure) {
        reject(failure)

        return
      }

      if (code !== 0) {
        reject(new Error('provider-request-failed'))

        return
      }

      resolve(Buffer.concat(chunks).toString('utf8'))
    })
  })
}

export function createOpenCodeTransport(
  invoke: CompletionTransport['complete'] = invokeCli,
): CompletionTransport {
  return {
    complete: async (input) => {
      try {
        const body = await invoke(input)

        if (Buffer.byteLength(body) > input.maxResponseBytes) {
          throw new Error('provider-response-size-limit')
        }

        const raw: unknown = JSON.parse(body)

        return Schema.decodeUnknownSync(Response, { onExcessProperty: 'error' })(raw).data.text
      } catch {
        throw new Error(input.signal.aborted ? 'provider-cancelled' : 'provider-request-failed')
      }
    },
  }
}
