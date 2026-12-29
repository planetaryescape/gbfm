import { describe, expect, it } from 'vitest'

import { parseMixTitle } from './mixTitle'

describe('parseMixTitle', () => {
  it.each([
    ['gb#66', 66, 'gb#66'],
    ['gb#65 - ambient tape', 65, 'Ambient tape'],
    ['gb#60 - sunday scaries antidote.', 60, 'Sunday scaries antidote'],
    ['gb#55 - ambient, hip hop, bass, alternative', 55, 'Ambient, hip hop, bass, alternative'],
    ['gb#47 - Guest Mix by Difuz', 47, 'Guest Mix by Difuz'],
    ['gb#12 - to be continued...', 12, 'To be continued...'],
    ['TRANSMISSION 001: SIGNAL ARRIVES', null, 'Signal Arrives'],
    ['Transmission 2: Night with KMRU', null, 'Night with KMRU'],
    ['Live at 45 - part 2', null, 'Live at 45 - part 2'],
    ['TRANSMISSION', null, 'TRANSMISSION'],
  ])('%s', (raw, number, title) => {
    expect(parseMixTitle(raw)).toEqual({ number, title })
  })
})
