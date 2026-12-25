import { describe, expect, it } from 'vitest'

import { PlayerProviderMessage } from './domain'
import { playerShortcut } from './shortcuts'

describe('playerShortcut', () => {
  it('maps space to play or pause and arrows to ten second jumps', () => {
    expect(playerShortcut(' ')).toEqual(PlayerProviderMessage.RequestedTogglePlayPause())
    expect(playerShortcut('ArrowLeft')).toEqual(
      PlayerProviderMessage.RequestedJump({ seconds: -10 }),
    )
    expect(playerShortcut('ArrowRight')).toEqual(
      PlayerProviderMessage.RequestedJump({ seconds: 10 }),
    )
  })

  it('leaves every other key alone', () => {
    expect(playerShortcut('k')).toBeNull()
    expect(playerShortcut('Enter')).toBeNull()
  })
})
