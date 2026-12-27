import { useAtom, useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { useCallback, useRef, useState } from 'react'
import { Platform } from 'react-native'
import type { SearchBarCommands } from 'react-native-screens'

import { LargeTitleHeader } from '@/components/LargeTitleHeader'
import { LoadingRows } from '@/components/LoadingRows'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { SearchField } from '@/components/SearchField'
import { searchQueryAtom, searchResultsAtom } from '@/store/atoms/search'

import { BrowseSearch } from './BrowseSearch'
import { NativeSearchHeader } from './NativeSearchHeader'
import { RecentSearches } from './RecentSearches'
import { recentSearchesAtom, rememberSearch } from './searchHistory'
import { SearchResults } from './SearchResults'

const placeholder = 'Mixes, artists, tweets'

const hasNativeField = Platform.OS === 'ios'

export function SearchScreen() {
  const searchBar = useRef<SearchBarCommands>(null)
  const [focused, setFocused] = useState(false)
  const [query, setQuery] = useAtom(searchQueryAtom)
  const [recent, setRecent] = useAtom(recentSearchesAtom)
  const result = useAtomValue(searchResultsAtom)
  const refresh = useAtomRefresh(searchResultsAtom)
  const searching = query.trim().length > 0

  const remember = useCallback(
    (search: string) => setRecent((searches) => rememberSearch(searches, search)),
    [setRecent],
  )

  const searchAgain = (search: string) => {
    searchBar.current?.setText(search)
    setQuery(search)
  }

  return (
    <>
      {hasNativeField ? (
        <NativeSearchHeader
          ref={searchBar}
          placeholder={placeholder}
          onChange={setQuery}
          onFocusChange={setFocused}
          onSubmit={remember}
        />
      ) : null}
      <ScrollScreen hasHeader={hasNativeField}>
        {hasNativeField ? null : (
          <>
            <LargeTitleHeader title='Search' />
            <SearchField
              label={placeholder}
              value={query}
              onChangeText={setQuery}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onSubmitEditing={() => remember(query)}
            />
          </>
        )}
        <OfflineBanner detail='Search needs a connection.' onRetry={refresh} />
        {searching ? (
          <ResultView result={result} onRetry={refresh}>
            {(value) =>
              value?.query === query.trim() ? (
                <SearchResults key={value.query} {...value} onOpen={() => remember(value.query)} />
              ) : (
                <LoadingRows />
              )
            }
          </ResultView>
        ) : focused && recent.length > 0 ? (
          <RecentSearches searches={recent} onSelect={searchAgain} onClear={() => setRecent([])} />
        ) : (
          <BrowseSearch />
        )}
      </ScrollScreen>
    </>
  )
}
