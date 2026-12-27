import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import type { LabelResponse } from '@gbfm/api/music'
import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Avatar } from '@/components/Avatar'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { HeaderOverflowMenu } from '@/components/OverflowMenu'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { TweetBlocks } from '@/components/Tweets/TweetBlocks'
import { labelFamily } from '@/store/atoms/labels'
import { textStyles } from '@/theme/type'

import { LoadingProfile, profileImageSize } from './LoadingProfile'
import { sharePage } from './sharePage'
import { TagChips } from './TagChips'

function LabelDetails({ label }: { readonly label: LabelResponse }) {
  return (
    <View style={{ gap: 16 }}>
      <Avatar name={label.name} uri={label.imageUrl} size={profileImageSize} />
      <View style={{ gap: 6 }}>
        <AppText variant='title'>{label.name}</AppText>
        {label.description ? <AppText>{label.description}</AppText> : null}
      </View>
      {label.genres?.length ? <TagChips tags={label.genres} /> : null}
      {label.richContent ? (
        <TweetBlocks blocks={label.richContent.blocks} size={textStyles.body.fontSize} />
      ) : label.content.trim() ? (
        <AppText selectable>{label.content}</AppText>
      ) : null}
    </View>
  )
}

export function LabelScreen({ slug }: { readonly slug: string }) {
  const atom = labelFamily(slug)
  const label = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)

  return (
    <>
      <HeaderOverflowMenu
        items={[
          { title: 'Share', onPress: () => sharePage(`/labels/${encodeURIComponent(slug)}`) },
        ]}
      />
      <ScrollScreen>
        <OfflineBanner detail='This page may be out of date.' onRetry={refresh} />
        <ResultView result={label} onRetry={refresh} loading={<LoadingProfile />}>
          {(value) =>
            value ? <LabelDetails label={value} /> : <EmptyState title='This label is not here' />
          }
        </ResultView>
      </ScrollScreen>
    </>
  )
}
