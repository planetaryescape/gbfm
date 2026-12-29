import { View } from 'react-native'

import { Button } from '@/components/Button'
import { ListRow } from '@/components/ListRow'
import { SectionTitle } from '@/components/SectionTitle'

export function RecentSearches({
  searches,
  onSelect,
  onClear,
}: {
  readonly searches: ReadonlyArray<string>
  readonly onSelect: (search: string) => void
  readonly onClear: () => void
}) {
  return (
    <>
      <View
        style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <SectionTitle>Recent</SectionTitle>
        <Button
          label='Clear'
          variant='quiet'
          accessibilityLabel='Clear recent searches'
          onPress={onClear}
        />
      </View>
      {searches.map((search) => (
        <ListRow
          key={search}
          title={search}
          trailing={null}
          accessibilityLabel={`Search for ${search}`}
          onPress={() => onSelect(search)}
        />
      ))}
    </>
  )
}
