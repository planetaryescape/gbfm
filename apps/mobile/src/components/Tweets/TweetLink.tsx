import { useState } from 'react'
import { Linking } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { tweetLinkUrl } from '@/tweets/tweetContent'

import { SwipeExclusion } from './SwipeExclusion'

export function useTweetLink(href: string) {
  const [failed, setFailed] = useState(false)

  const open = async () => {
    const url = tweetLinkUrl(href)

    if (!url) {
      setFailed(true)

      return
    }

    try {
      await Linking.openURL(url)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }

  return { open, failed }
}

export function TweetLink({ href, label }: { readonly href: string; readonly label: string }) {
  const { open, failed } = useTweetLink(href)

  return (
    <>
      <SwipeExclusion>
        <Button role='link' label={label} onPress={() => void open()} />
      </SwipeExclusion>
      {failed ? (
        <AppText variant='caption' accessibilityRole='alert'>
          Couldn't open this link. Tap to try again.
        </AppText>
      ) : null}
    </>
  )
}
