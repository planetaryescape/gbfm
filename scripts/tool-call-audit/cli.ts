import { measureEvents, parseEvents } from './measure'

const [input, ...extra] = process.argv.slice(2)

if (input === undefined || extra.length > 0) {
  await Bun.write(Bun.stderr, 'Usage: bun scripts/tool-call-audit/cli.ts private-metadata.jsonl\n')
  process.exitCode = 1
} else {
  try {
    const file = Bun.file(input)

    if (file.size > 256 * 1024 * 1024) {
      await Bun.write(
        Bun.stderr,
        'Audit input exceeds 256 MiB. Split the source before collection.\n',
      )
      process.exitCode = 1
    } else {
      const parsed = parseEvents(await file.text())

      if (parsed.status !== 'parsed') {
        await Bun.write(Bun.stderr, `Invalid audit metadata at line ${parsed.line}.\n`)
        process.exitCode = 1
      } else {
        const result = measureEvents(parsed.events)

        if (result.status !== 'measured') {
          await Bun.write(
            Bun.stderr,
            'Conflicting invocation identities. Reconcile source replicas.\n',
          )
          process.exitCode = 1
        } else {
          await Bun.write(Bun.stdout, `${JSON.stringify(result, null, 2)}\n`)
        }
      }
    }
  } catch {
    await Bun.write(Bun.stderr, 'Could not read audit metadata. No source contents were printed.\n')
    process.exitCode = 1
  }
}
