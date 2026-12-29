import { type ReactNode, useState } from 'react'
import { View } from 'react-native'

import { Button } from '@/components/Button'
import { SectionTitle } from '@/components/SectionTitle'

const previewCount = 5

export function ResultSection<Item>({
  title,
  items,
  children,
}: {
  readonly title: string
  readonly items: ReadonlyArray<Item>
  readonly children: (items: ReadonlyArray<Item>) => ReactNode
}) {
  const [expanded, setExpanded] = useState(false)

  if (items.length === 0) return null

  return (
    <View>
      <SectionTitle>{title}</SectionTitle>
      {children(expanded ? items : items.slice(0, previewCount))}
      {!expanded && items.length > previewCount ? (
        <View style={{ alignItems: 'flex-start', paddingTop: 12 }}>
          <Button
            label='Show more'
            accessibilityLabel={`Show more ${title.toLowerCase()}`}
            onPress={() => setExpanded(true)}
          />
        </View>
      ) : null}
    </View>
  )
}
