import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Match } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { ListRow } from '@/components/ListRow'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { TextTabs } from '@/components/TextTabs'
import { routes } from '@/navigation/routes'
import { mixesAtom } from '@/store/atoms/mixes'
import { taggedEditorialsFamily, taggedTweetsFamily } from '@/store/atoms/tags'
import { tagLabel } from '@/tweets/tagText'

import { mixesTagged, openingTab, type TagTab } from './catalogue'
import { MixList } from './MixList'
import { SuggestedTags } from './SuggestedTags'
import { TweetLineRow } from './TweetLineRow'

const tabs: ReadonlyArray<{ readonly value: TagTab; readonly label: string }> = [
  { value: 'mixes', label: 'Mixes' },
  { value: 'tweets', label: 'Tweets' },
  { value: 'editorial', label: 'Editorial' },
]

const countOf = <Item, E>(result: AsyncResult.AsyncResult<ReadonlyArray<Item>, E>) =>
  AsyncResult.isSuccess(result) ? result.value.length : null

export function TagScreen({ tag }: { readonly tag: string }) {
  const router = useRouter()
  const [chosen, setChosen] = useState<TagTab | null>(null)
  const tweetsAtom = taggedTweetsFamily(tag)
  const editorialsAtom = taggedEditorialsFamily(tag)
  const mixes = AsyncResult.map(useAtomValue(mixesAtom), (all) => mixesTagged(all, tag))
  const tweets = useAtomValue(tweetsAtom)
  const editorials = useAtomValue(editorialsAtom)
  const refreshMixes = useAtomRefresh(mixesAtom)
  const refreshTweets = useAtomRefresh(tweetsAtom)
  const refreshEditorials = useAtomRefresh(editorialsAtom)
  const label = tagLabel(tag)

  const counts = {
    mixes: countOf(mixes),
    tweets: countOf(tweets),
    editorial: countOf(editorials),
  }

  const selected = chosen ?? openingTab(counts)
  const nothing = Object.values(counts).every((count) => count === 0)

  const refresh = () => {
    refreshMixes()
    refreshTweets()
    refreshEditorials()
  }

  return (
    <ScrollScreen>
      <AppText variant='largeTitle'>{label}</AppText>
      <OfflineBanner detail='This page may be out of date.' onRetry={refresh} />
      {nothing ? (
        <SuggestedTags title={`Nothing tagged “${label}” yet`} detail='Try one of these tags.' />
      ) : (
        <>
          <TextTabs tabs={tabs} selected={selected} onSelect={setChosen} />
          <View>
            {Match.value(selected).pipe(
              Match.when('mixes', () => (
                <ResultView result={mixes} onRetry={refreshMixes}>
                  {(items) =>
                    items.length > 0 ? (
                      <MixList mixes={items} />
                    ) : (
                      <EmptyState title={`No mixes tagged “${label}” yet`} />
                    )
                  }
                </ResultView>
              )),
              Match.when('tweets', () => (
                <ResultView result={tweets} onRetry={refreshTweets}>
                  {(items) =>
                    items.length > 0 ? (
                      items.map((tweet) => (
                        <TweetLineRow
                          key={tweet.id}
                          tweet={tweet}
                          onPress={() => router.push(routes.tweet(tweet.slug))}
                        />
                      ))
                    ) : (
                      <EmptyState title={`No tweets tagged “${label}” yet`} />
                    )
                  }
                </ResultView>
              )),
              Match.when('editorial', () => (
                <ResultView result={editorials} onRetry={refreshEditorials}>
                  {(items) =>
                    items.length > 0 ? (
                      items.map(({ id, slug, title, creators }) => (
                        <ListRow
                          key={id}
                          title={title}
                          detail={creators.map((creator) => creator.name).join(', ')}
                          onPress={() => router.push(routes.editorial(slug))}
                        />
                      ))
                    ) : (
                      <EmptyState title={`No editorial tagged “${label}” yet`} />
                    )
                  }
                </ResultView>
              )),
              Match.exhaustive,
            )}
          </View>
        </>
      )}
    </ScrollScreen>
  )
}
