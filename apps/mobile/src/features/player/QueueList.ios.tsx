import * as SwiftUI from '@expo/ui/swift-ui'
import * as nativeModifiers from '@expo/ui/swift-ui/modifiers'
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
        <SwiftUI.SwipeActions
          modifiers={[
            nativeModifiers.listRowBackground('clear'),
            nativeModifiers.listRowSeparatorTint(colors.line),
            nativeModifiers.listRowInsets({
              top: 10,
              bottom: 10,
              leading: spacing.page,
              trailing: spacing.page,
            }),
          ]}>
          <SwiftUI.Button
            onPress={() => onPlay(index)}
            modifiers={[nativeModifiers.buttonStyle('plain')]}>
            <SwiftUI.HStack
              spacing={12}
              modifiers={[nativeModifiers.contentShape(nativeModifiers.shapes.rectangle())]}>
              <SwiftUI.VStack alignment='leading' spacing={2}>
                <SwiftUI.Text
                  modifiers={[
                    nativeModifiers.font({ textStyle: 'body', weight: 'semibold' }),
                    nativeModifiers.foregroundStyle(colors.ink),
                    nativeModifiers.lineLimit(2),
                  ]}>
                  {title}
                </SwiftUI.Text>
                {detail ? (
                  <SwiftUI.Text
                    modifiers={[
                      nativeModifiers.font({ textStyle: 'subheadline' }),
                      nativeModifiers.foregroundStyle(colors.dim),
                      nativeModifiers.lineLimit(1),
                    ]}>
                    {detail}
                  </SwiftUI.Text>
                ) : null}
              </SwiftUI.VStack>
              <SwiftUI.Spacer />
              <SwiftUI.Image
                systemName='line.3.horizontal'
                size={16}
                color={colors.dim}
                modifiers={[nativeModifiers.accessibilityHidden()]}
              />
            </SwiftUI.HStack>
          </SwiftUI.Button>
          <SwiftUI.SwipeActions.Actions edge='trailing'>
            <SwiftUI.Button
              // oxlint-disable-next-line jsx-a11y/aria-role -- Expo SwiftUI ButtonRole is native, not ARIA; destructive preserves the system delete action.
              role='destructive'
              label='Remove'
              systemImage='trash'
              onPress={() => onRemove(index)}
            />
          </SwiftUI.SwipeActions.Actions>
          <SwiftUI.SwipeActions.Actions edge='leading'>
            <SwiftUI.Button
              label='Play next'
              systemImage='text.line.first.and.arrowtriangle.forward'
              onPress={() => onMove(index, 0)}
              modifiers={[nativeModifiers.tint(colors.tint)]}
            />
          </SwiftUI.SwipeActions.Actions>
        </SwiftUI.SwipeActions>
      )
    },
    [colors, onMove, onPlay, onRemove],
  )

  return (
    <SwiftUI.Host style={{ flex: 1 }} colorScheme={isDark ? 'dark' : 'light'}>
      <SwiftUI.List
        modifiers={[
          nativeModifiers.listStyle('plain'),
          nativeModifiers.scrollContentBackground('hidden'),
        ]}>
        <SwiftUI.List.ForEach
          data={tracks}
          keyExtractor={keyOf}
          onMove={([from], destination) => {
            if (from !== undefined) onMove(from, destination > from ? destination - 1 : destination)
          }}>
          {renderRow}
        </SwiftUI.List.ForEach>
      </SwiftUI.List>
    </SwiftUI.Host>
  )
}
