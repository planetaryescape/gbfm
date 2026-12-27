import type { RichContentDocument } from '@gbfm/rich-content/schema'
import { useState } from 'react'
import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { TweetBlocks } from '@/components/Tweets/TweetBlocks'

import { TextLink } from './TextLink'
import { writeUpOf } from './writeUp'

const TEXT_SIZE = 16

export function WriteUp({
  document,
  description,
}: {
  readonly document: RichContentDocument | undefined
  readonly description: string | null
}) {
  const [expanded, setExpanded] = useState(false)
  const { lead, rest } = writeUpOf(document)

  if (lead.length === 0) return description ? <AppText tone='dim'>{description}</AppText> : null

  return (
    <View style={{ gap: 4 }}>
      <TweetBlocks blocks={expanded ? [...lead, ...rest] : lead} size={TEXT_SIZE} />
      {rest.length > 0 ? (
        <TextLink
          label={expanded ? 'Read less' : 'Read more'}
          onPress={() => setExpanded((value) => !value)}
        />
      ) : null}
    </View>
  )
}
