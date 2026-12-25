import { RichContentDocument } from '@gbfm/rich-content/schema'
import { parseRichContent } from '@gbfm/rich-content/source'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { liftTracklist } from './mix-document'

const tracklist = ':::tracklist\n- 00:00 Intro\n:::'

const parse = (source: string) =>
  Schema.decodeUnknownSync(RichContentDocument)(parseRichContent(source).document)

describe('liftTracklist', () => {
  it('removes the tracklist and its heading and keeps the rest', () => {
    const lifted = liftTracklist(parse(`## Notes\n\n## Tracklist\n\n${tracklist}`))

    expect(lifted?.blocks).toEqual(parse('## Notes').blocks)
  })

  it('leaves documents alone unless there is exactly one tracklist', () => {
    expect(liftTracklist(parse('## Notes'))).toBeNull()
    expect(liftTracklist(parse(`${tracklist}\n\n${tracklist}`))).toBeNull()
  })
})
