import { useRouter } from 'expo-router'
import { Pressable, View } from 'react-native'

import type { Show } from '@/api/shows'
import { AppText } from '@/components/AppText'
import { Artwork } from '@/components/Artwork'
import { LoadingBlock, LoadingRows } from '@/components/LoadingRows'
import { EmptyState } from '@/components/MessageState'
import { SectionTitle } from '@/components/SectionTitle'
import { mixSummary } from '@/music/mixSummary'
import { routes } from '@/navigation/routes'
import type { Mix } from '@/store/atoms/mixes'
import { useIsOffline } from '@/store/useIsOffline'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

import { ListenButton } from './ListenButton'
import { MixByline } from './MixByline'
import { MixLinkRow } from './MixLinkRow'
import { showOf } from './showOf'
import { TextLink } from './TextLink'

const MORE_MIXES = 4

const OFFLINE_MIXES = 8

function NewestMix({ mix, show }: { readonly mix: Mix; readonly show: Show | undefined }) {
  const router = useRouter()
  const { title } = mixSummary(mix)

  return (
    <View style={{ gap: 12 }}>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={`Open ${title}`}
        onPress={() => router.push(routes.mix(mix.slug))}
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
        <Artwork
          slug={mix.slug}
          thumbnailUrl={mix.thumbnailUrl}
          showThumbnailUrl={show?.thumbnailUrl}
          draft={mix.draft}
        />
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <AppText variant='section'>{title}</AppText>
          <MixByline mix={mix} isNewest />
        </View>
        <ListenButton mix={mix} />
      </View>
    </View>
  )
}

export function HomeMixesLoading() {
  const colors = useThemeColors()

  return (
    <View>
      <View style={{ aspectRatio: 1, backgroundColor: colors.fill, borderRadius: radii.artwork }} />
      <View style={{ gap: 8, paddingTop: 16, paddingBottom: 28 }}>
        <LoadingBlock width='38%' height={20} />
        <LoadingBlock width='55%' height={12} />
      </View>
      <LoadingRows count={3} />
    </View>
  )
}

export function HomeMixes({
  mixes,
  shows,
}: {
  readonly mixes: ReadonlyArray<Mix>
  readonly shows: ReadonlyArray<Show>
}) {
  const router = useRouter()
  const offline = useIsOffline()
  const [newest] = mixes

  if (!newest)
    return <EmptyState title='No mixes yet' detail='New mixes appear here when they are out.' />

  const listed = offline ? mixes.slice(0, OFFLINE_MIXES) : mixes.slice(1, 1 + MORE_MIXES)

  return (
    <View>
      {offline ? null : <NewestMix mix={newest} show={showOf(newest, shows)} />}
      {listed.length > 0 && !offline ? <SectionTitle>More mixes</SectionTitle> : null}
      {listed.map((mix) => (
        <MixLinkRow key={mix.id} mix={mix} shows={shows} />
      ))}
      <TextLink
        label={mixes.length === 1 ? 'All mixes' : `All ${mixes.length} mixes`}
        onPress={() => router.push(routes.mixes)}
      />
    </View>
  )
}
