import {
  Button,
  Host,
  HStack,
  Image,
  List,
  Spacer,
  SwipeActions,
  Text,
  VStack,
} from '@expo/ui/swift-ui'
import {
  accessibilityHidden,
  buttonStyle,
  contentShape,
  font,
  foregroundStyle,
  lineLimit,
  listRowBackground,
  listRowInsets,
  listRowSeparatorTint,
  listStyle,
  scrollContentBackground,
  shapes,
  tint,
} from '@expo/ui/swift-ui/modifiers'
import type { QueueTrackType } from '@gbfm/player'
import { useCallback } from 'react'

import { useIsDark, useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'

import { type QueueListProps, queueRow } from './queueRow'

const keyOf = (track: QueueTrackType) => track.id

export function QueueList({ tracks, onPlay, onRemove, onMove }: QueueListProps) {
  const colors = useThemeColors()
  const isDark = useIsDark()

  const renderRow = useCallback(
    ({ item, index }: { readonly item: QueueTrackType; readonly index: number }) => {
      const { title, detail } = queueRow(item)

      return (
        <SwipeActions
          modifiers={[
            listRowBackground('clear'),
            listRowSeparatorTint(colors.line),
            listRowInsets({ top: 10, bottom: 10, leading: spacing.page, trailing: spacing.page }),
          ]}>
          <Button onPress={() => onPlay(index)} modifiers={[buttonStyle('plain')]}>
            <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
              <VStack alignment='leading' spacing={2}>
                <Text
                  modifiers={[
                    font({ textStyle: 'body', weight: 'semibold' }),
                    foregroundStyle(colors.ink),
                    lineLimit(2),
                  ]}>
                  {title}
                </Text>
                {detail ? (
                  <Text
                    modifiers={[
                      font({ textStyle: 'subheadline' }),
                      foregroundStyle(colors.dim),
                      lineLimit(1),
                    ]}>
                    {detail}
                  </Text>
                ) : null}
              </VStack>
              <Spacer />
              <Image
                systemName='line.3.horizontal'
                size={16}
                color={colors.dim}
                modifiers={[accessibilityHidden()]}
              />
            </HStack>
          </Button>
          <SwipeActions.Actions edge='trailing'>
            <Button
              role='destructive'
              label='Remove'
              systemImage='trash'
              onPress={() => onRemove(index)}
            />
          </SwipeActions.Actions>
          <SwipeActions.Actions edge='leading'>
            <Button
              label='Play next'
              systemImage='text.line.first.and.arrowtriangle.forward'
              onPress={() => onMove(index, 0)}
              modifiers={[tint(colors.tint)]}
            />
          </SwipeActions.Actions>
        </SwipeActions>
      )
    },
    [colors, onMove, onPlay, onRemove],
  )

  return (
    <Host style={{ flex: 1 }} colorScheme={isDark ? 'dark' : 'light'}>
      <List modifiers={[listStyle('plain'), scrollContentBackground('hidden')]}>
        <List.ForEach
          data={tracks}
          keyExtractor={keyOf}
          onMove={([from], destination) => {
            if (from !== undefined) onMove(from, destination > from ? destination - 1 : destination)
          }}>
          {renderRow}
        </List.ForEach>
      </List>
    </Host>
  )
}
