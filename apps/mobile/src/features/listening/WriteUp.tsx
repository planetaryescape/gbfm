import type { RichContentDocument } from '@gbfm/rich-content/schema'
import { useState } from 'react'
import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { TweetBlocks } from '@/components/Tweets/TweetBlocks'

import { TextLink } from './TextLink'
import { writeUpContent, type WriteUpPolicy } from './writeUpContent'

export function WriteUp({
  document,
  description,
  policy,
}: {
  readonly document: RichContentDocument | undefined
  readonly description: string | null
  readonly policy: WriteUpPolicy
}) {
  const [expanded, setExpanded] = useState(false)
  const content = writeUpContent(document, description, policy)

  if (content.policy === 'private-preview')
    return (
      <View style={{ gap: 8 }}>
        <AppText variant='supporting' tone='dim'>
          Private preview. Images and embedded media are hidden.
        </AppText>
        {content.text ? <AppText selectable>{content.text}</AppText> : null}
      </View>
    )

  const { lead, rest } = content

  if (lead.length === 0) return description ? <AppText tone='dim'>{description}</AppText> : null

  return (
    <View style={{ gap: 4 }}>
      <TweetBlocks blocks={expanded ? [...lead, ...rest] : lead} scale='body' />
      {rest.length > 0 ? (
        <TextLink
          label={expanded ? 'Read less' : 'Read more'}
          onPress={() => setExpanded((value) => !value)}
        />
      ) : null}
    </View>
  )
}
