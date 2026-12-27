import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Stack, useRouter } from 'expo-router'
import { Pressable, View } from 'react-native'

import { prefetchEditorial, type EditorialSummary } from '@/api/editorials'
import { AppText } from '@/components/AppText'
import { CachedImage } from '@/components/CachedImage'
import { LargeTitleHeader } from '@/components/LargeTitleHeader'
import { ListRow } from '@/components/ListRow'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { splitFeatured } from '@/editorial/featured'
import { routes } from '@/navigation/routes'
import { editorialListAtom } from '@/store/atoms/editorialList'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

function FeaturedEditorial({
  post,
  onPress,
}: {
  readonly post: EditorialSummary
  readonly onPress: () => void
}) {
  const colors = useThemeColors()

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={`Read ${post.title}`}
      onPressIn={() => prefetchEditorial(post.slug)}
      onPress={onPress}
      style={({ pressed }) => ({ gap: 10, paddingBottom: 20, opacity: pressed ? 0.6 : 1 })}>
      {post.thumbnailUrl ? (
        <CachedImage
          uri={post.thumbnailUrl}
          targetWidth={1080}
          style={{
            width: '100%',
            aspectRatio: 1.6,
            borderRadius: radii.artwork,
            backgroundColor: colors.fill,
          }}
        />
      ) : null}
      <View style={{ gap: 3 }}>
        <AppText variant='section'>{post.title}</AppText>
        {post.description ? <AppText tone='dim'>{post.description}</AppText> : null}
      </View>
    </Pressable>
  )
}

export function EditorialListScreen() {
  const result = useAtomValue(editorialListAtom)
  const refresh = useAtomRefresh(editorialListAtom)
  const router = useRouter()

  return (
    <ScrollScreen onRefresh={refresh}>
      <Stack.Screen options={{ title: '' }} />
      <LargeTitleHeader title='Editorial' />
      <OfflineBanner
        detail='Showing saved editorial. New pages need a connection.'
        onRetry={refresh}
      />
      <ResultView result={result} onRetry={refresh}>
        {(posts) => {
          const { featured, rest } = splitFeatured(posts)

          return posts.length === 0 ? (
            <EmptyState title='No editorial yet' detail='New listening notes will appear here.' />
          ) : (
            <View>
              {featured ? (
                <FeaturedEditorial
                  post={featured}
                  onPress={() => router.push(routes.editorial(featured.slug))}
                />
              ) : null}
              {rest.map((post) => (
                <ListRow
                  key={post.id}
                  title={post.title}
                  detail={post.creators.map(({ name }) => name).join(', ')}
                  onPress={() => router.push(routes.editorial(post.slug))}
                />
              ))}
            </View>
          )
        }}
      </ResultView>
    </ScrollScreen>
  )
}
