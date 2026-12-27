import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { useRouter } from 'expo-router'
import { View } from 'react-native'

import { ListRow } from '@/components/ListRow'
import { LoadingBlock } from '@/components/LoadingRows'
import { ResultView } from '@/components/ResultView'
import { ShowCard } from '@/components/ShowCard'
import { routes } from '@/navigation/routes'
import { showsAtom } from '@/store/atoms/shows'
import { radii } from '@/theme/shape'

const links = [
  { title: 'All shows', href: routes.shows },
  { title: 'Mixes', href: routes.mixes },
  { title: 'Editorial', href: routes.editorials },
  { title: 'Labels', href: routes.labels },
  { title: 'DJs', href: routes.djs },
]

export function BrowseSearch() {
  const router = useRouter()
  const shows = useAtomValue(showsAtom)
  const refresh = useAtomRefresh(showsAtom)

  return (
    <>
      <View style={{ gap: 9, paddingTop: 12, paddingBottom: 6 }}>
        <ResultView
          result={shows}
          onRetry={refresh}
          loading={
            <View
              accessible
              accessibilityRole='progressbar'
              accessibilityLabel='Loading shows'
              style={{ gap: 9 }}>
              <LoadingBlock height={96} radius={radii.card} />
              <LoadingBlock height={96} radius={radii.card} />
            </View>
          }>
          {(items) =>
            items
              .slice(0, 3)
              .map((show) => (
                <ShowCard
                  key={show.id}
                  show={show}
                  onPress={() => router.push(routes.show(show))}
                />
              ))
          }
        </ResultView>
      </View>
      {links.map(({ title, href }) => (
        <ListRow key={title} title={title} onPress={() => router.push(href)} />
      ))}
    </>
  )
}
