import { RichContentDocument } from '@gbfm/rich-content/schema'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { artistSummary, tracklistOf } from './tracklist'

const content = [
  'Notes before.',
  '- not a track',
  '',
  ':::tracklist',
  '- 00:05 [kimetsu.] & Friend\tQUASI (AN INTERLUDE) [Feat. someone]',
  '- 02:14 - Second Act\tHellix',
  '- 11:20 [kimetsu.] — [RAGING ON](https://example.com/raging) (feat. Guest)',
  '- [A Track With No Split](https://example.com/track)',
  ':::',
  '',
  '- 22:00 - a comment about the mix',
].join('\n')

describe('tracklistOf', () => {
  it('reads only the tracklist block from list responses', () => {
    expect(tracklistOf({ content })).toEqual([
      {
        artist: '[kimetsu.] & Friend',
        title: 'QUASI (AN INTERLUDE) [Feat. someone]',
        timestamp: 5,
      },
      { artist: 'Second Act', title: 'Hellix', timestamp: 134 },
      { artist: '[kimetsu.]', title: 'RAGING ON (feat. Guest)', timestamp: 680 },
      { title: 'A Track With No Split' },
    ])
  })

  it('prefers the parsed document over the source', () => {
    const richContent = Schema.decodeUnknownSync(Schema.fromJsonString(RichContentDocument))(
      '{"version":1,"blocks":[{"_tag":"Tracklist","tracks":[{"title":"From the server","timestamp":3}]}]}',
    )

    expect(tracklistOf({ content, richContent })).toEqual([
      { title: 'From the server', timestamp: 3 },
    ])
  })

  it('returns nothing when there is no tracklist', () => {
    expect(tracklistOf({ content: '- 17:30 - that transition was neat' })).toEqual([])
  })
})

describe('artistSummary', () => {
  it('names the first two different artists and skips tracks it cannot split', () => {
    expect(
      artistSummary([
        { title: 'Unsplit original string' },
        { artist: 'Lone', title: 'Sunken' },
        { title: 'lone - Again' },
        { title: 'Jazzuelle - Latitudes' },
        { artist: 'HTRK', title: 'Venter' },
      ]),
    ).toBe('Lone, Jazzuelle')
  })

  it('is empty when no artist is known', () => {
    expect(artistSummary([{ title: 'Unsplit original string' }])).toBeNull()
  })
})
