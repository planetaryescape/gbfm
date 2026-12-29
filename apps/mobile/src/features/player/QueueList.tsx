import { FlatList, View } from 'react-native'

import { Button } from '@/components/Button'
import { ListRow } from '@/components/ListRow'
import { spacing } from '@/theme/shape'

import { type QueueListProps, queueRow } from './queueRow'

export function QueueList({ tracks, onPlay, onRemove, onMove }: QueueListProps) {
  return (
    <FlatList
      data={tracks}
      keyExtractor={(track) => track.id}
      contentContainerStyle={{ paddingHorizontal: spacing.page, paddingBottom: spacing.section }}
      renderItem={({ item, index }) => {
        const row = queueRow(item)

        return (
          <ListRow
            {...row}
            onPress={() => onPlay(index)}
            trailing={
              <View style={{ flexDirection: 'row' }}>
                {index > 0 ? (
                  <Button
                    label={`Move ${row.title} up`}
                    variant='quiet'
                    glyph='chevronUp'
                    iconOnly
                    onPress={() => onMove(index, index - 1)}
                  />
                ) : null}
                <Button
                  label={`Remove ${row.title} from queue`}
                  variant='quiet'
                  glyph='close'
                  iconOnly
                  onPress={() => onRemove(index)}
                />
              </View>
            }
          />
        )
      }}
    />
  )
}
