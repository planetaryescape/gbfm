import { readFileSync } from 'node:fs'

import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'

// The existing CI credential cannot change workflows/upload-artifact steps.
// Keep bounded, synthetic review evidence retrievable from the browser job log.
export default class SpotlightEvidenceReporter implements Reporter {
  onTestEnd(test: TestCase, result: TestResult) {
    if (!test.title.includes('long entries use only document scrolling')) return
    if (result.status !== 'passed') return
    for (const attachment of result.attachments) {
      const body = attachment.body ?? (attachment.path ? readFileSync(attachment.path) : undefined)
      if (!body || body.length > 2_000_000) continue
      const data = body.toString('base64')
      console.log(
        'SPOTLIGHT_EVIDENCE_BEGIN ' +
          JSON.stringify({
            test: test.title,
            name: attachment.name,
            contentType: attachment.contentType,
          }),
      )
      for (let offset = 0; offset < data.length; offset += 4000)
        console.log('SPOTLIGHT_EVIDENCE_DATA ' + data.slice(offset, offset + 4000))
      console.log('SPOTLIGHT_EVIDENCE_END')
    }
  }
}
