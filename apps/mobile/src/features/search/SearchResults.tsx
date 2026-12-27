import { type Href, useRouter } from 'expo-router'

import type { GroupedResults } from '@/api/search'
import { ListRow } from '@/components/ListRow'
import { routes } from '@/navigation/routes'

import { listedMixes } from './catalogue'
import { MixList } from './MixList'
import { ResultSection } from './ResultSection'
import { SuggestedTags } from './SuggestedTags'
import { TweetLineRow } from './TweetLineRow'
import { useMixCatalogue } from './useMixCatalogue'

export function SearchResults({
  query,
  results,
  onOpen,
}: {
  readonly query: string
  readonly results: GroupedResults
  readonly onOpen: () => void
}) {
  const router = useRouter()
  const catalogue = useMixCatalogue()

  const open = (href: Href) => {
    onOpen()
    router.push(href)
  }

  if (Object.values(results).every((group) => group.length === 0))
    return (
      <SuggestedTags
        title={`Nothing for “${query}” yet`}
        detail='Check the spelling, or start from a tag.'
      />
    )

  return (
    <>
      <ResultSection title='Mixes' items={listedMixes(results.mixes, catalogue)}>
        {(mixes) => <MixList mixes={mixes} onOpen={onOpen} />}
      </ResultSection>
      <ResultSection title='Shows' items={results.shows}>
        {(shows) =>
          shows.map(({ id, slug, title, description }) => (
            <ListRow
              key={id}
              title={title ?? slug}
              detail={description}
              onPress={() => open(routes.show({ slug, title: title ?? slug }))}
            />
          ))
        }
      </ResultSection>
      <ResultSection title='Editorial' items={results.editorials}>
        {(editorials) =>
          editorials.map(({ id, slug, title, description }) => (
            <ListRow
              key={id}
              title={title ?? slug}
              detail={description}
              onPress={() => open(routes.editorial(slug))}
            />
          ))
        }
      </ResultSection>
      <ResultSection title='Tweets' items={results.tweets}>
        {(tweets) =>
          tweets.map((tweet) => (
            <TweetLineRow
              key={tweet.id}
              tweet={tweet}
              onPress={() => open(routes.tweet(tweet.slug))}
            />
          ))
        }
      </ResultSection>
    </>
  )
}
