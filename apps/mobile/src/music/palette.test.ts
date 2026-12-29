import { describe, expect, it } from 'vitest'

import { colourPair } from './palette'

describe('colourPair', () => {
  it('follows the mix number', () => {
    expect(colourPair('gb63', 63).deep).toBe('#0a3d5c')
    expect(colourPair('gb66', 66)).toEqual({ deep: '#2a2468', pale: '#f2b3d6' })
    expect(colourPair('anything', 66)).toEqual(colourPair('gb66', 66))
  })

  it('keeps slug colours stable between releases', () => {
    expect(colourPair('gbfm').deep).toBe('#2f6fa8')
    expect(colourPair('farendradio').deep).toBe('#7a1f45')
  })
})
