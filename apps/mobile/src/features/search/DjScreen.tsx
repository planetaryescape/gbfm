import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { View } from 'react-native'

import type { Dj } from '@/api/djs'
import { AppText } from '@/components/AppText'
import { Avatar } from '@/components/Avatar'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { HeaderOverflowMenu } from '@/components/OverflowMenu'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { SectionTitle } from '@/components/SectionTitle'
import { djFamily } from '@/store/atoms/djs'

import { listedMixes } from './catalogue'
import { DjLinks } from './DjLinks'
import { LoadingProfile, profileImageSize } from './LoadingProfile'
import { mixCountLabel } from './mixCount'
import { MixList } from './MixList'
import { sharePage } from './sharePage'
import { useMixCatalogue } from './useMixCatalogue'

function DjDetails({ dj }: { readonly dj: Dj }) {
  const catalogue = useMixCatalogue()

  return (
    <>
      <View style={{ gap: 12 }}>
        <Avatar name={dj.name} uri={dj.image} size={profileImageSize} />
        <View style={{ gap: 4 }}>
          <AppText variant='title'>{dj.name}</AppText>
          {dj.bio ? <AppText tone='dim'>{dj.bio}</AppText> : null}
        </View>
        {dj.socialLinks.length > 0 ? <DjLinks links={dj.socialLinks} /> : null}
      </View>
      {dj.mixes.length > 0 ? (
        <>
          <SectionTitle>{mixCountLabel(dj.mixes.length)}</SectionTitle>
          <MixList mixes={listedMixes(dj.mixes, catalogue)} />
        </>
      ) : (
        <EmptyState title='No mixes yet' />
      )}
    </>
  )
}

export function DjScreen({ username }: { readonly username: string }) {
  const atom = djFamily(username)
  const dj = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)

  return (
    <>
      <HeaderOverflowMenu
        items={[
          { title: 'Share', onPress: () => sharePage(`/profile/${encodeURIComponent(username)}`) },
        ]}
      />
      <ScrollScreen>
        <OfflineBanner detail='This page may be out of date.' onRetry={refresh} />
        <ResultView result={dj} onRetry={refresh} loading={<LoadingProfile />}>
          {(value) =>
            value ? <DjDetails dj={value} /> : <EmptyState title='This DJ is not here' />
          }
        </ResultView>
      </ScrollScreen>
    </>
  )
}
