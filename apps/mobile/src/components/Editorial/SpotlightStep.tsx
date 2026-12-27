import type { RichContentBlock } from '@gbfm/rich-content/schema'
import { headingText, type SpotlightStep as Step } from '@gbfm/rich-content/spotlight'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { Pressable, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { CachedImage } from '@/components/CachedImage'
import { GlassSurface } from '@/components/GlassSurface'
import { HeaderOverflowMenu, type MenuItem } from '@/components/OverflowMenu'
import { Symbol } from '@/components/Symbol'
import { ReaderScrollView } from '@/components/Tweets/SwipeExclusion'
import { editorialPage } from '@/editorial/page'
import { MusicActions } from '@/features/posts/MusicActions'
import { haptics } from '@/feedback/haptics'
import { useThemeColors } from '@/theme/colors'
import { radii, spacing } from '@/theme/shape'
import { embedMusic, type MusicEmbed } from '@/tweets/postMusic'

import { SpotlightBlocks } from './SpotlightBlocks'

const emptyLead: ReadonlyArray<RichContentBlock> = []

export function EditorialPageView({
  title,
  blocks,
  lead = emptyLead,
  cover = null,
  position,
  menu,
  children,
}: {
  readonly title: string
  readonly blocks: ReadonlyArray<RichContentBlock>
  readonly lead?: ReadonlyArray<RichContentBlock>
  readonly cover?: string | null
  readonly position: string | null
  readonly menu: ReadonlyArray<MenuItem>
  readonly children?: ReactNode
}) {
  const colors = useThemeColors()
  const page = editorialPage({ lead, blocks, cover })
  const [chosen, setChosen] = useState<MusicEmbed | null>(null)
  const [notice, setNotice] = useState('')
  const selected = chosen && page.music.includes(chosen) ? chosen : (page.music[0] ?? null)

  const context = {
    music: page.music,
    selected,
    onSelect: (record: MusicEmbed) => {
      void haptics.select()
      setNotice('')
      setChosen(record)
    },
  }

  return (
    <MusicActions music={selected ? embedMusic(selected) : null} onNotice={setNotice}>
      {({ play, menu: musicMenu }) => (
        <View style={{ flex: 1, backgroundColor: colors.background }}>
          <HeaderOverflowMenu items={[...menu, ...musicMenu]} label='Reading and music actions' />
          <ReaderScrollView contentContainerStyle={{ paddingBottom: spacing.section }}>
            {page.picture ? (
              <CachedImage
                uri={page.picture.uri}
                targetWidth={1080}
                accessibilityLabel={page.picture.alt || `${title} picture`}
                style={{ width: '100%', aspectRatio: 1, backgroundColor: colors.fill }}
              />
            ) : null}
            <View style={{ padding: spacing.page, paddingTop: page.picture ? 18 : 24, gap: 14 }}>
              {position ? (
                <AppText variant='supporting' tone='dim' accessibilityLiveRegion='polite'>
                  {position}
                </AppText>
              ) : null}
              <AppText variant='title'>{title}</AppText>
              {page.lead.length > 0 ? (
                <SpotlightBlocks blocks={page.lead} context={context} />
              ) : null}
              <SpotlightBlocks blocks={page.blocks} context={context} />
              {children}
            </View>
          </ReaderScrollView>
          {notice ? (
            <AppText
              variant='supporting'
              tone='dim'
              accessibilityLiveRegion='polite'
              style={{ paddingHorizontal: spacing.page, paddingBottom: 8 }}>
              {notice}
            </AppText>
          ) : null}
          {selected ? (
            <View style={{ paddingHorizontal: spacing.page, paddingBottom: 12 }}>
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={play?.accessibilityLabel ?? selected.music.title}
                accessibilityState={{ disabled: !play || play.busy, busy: play?.busy ?? false }}
                disabled={!play || play.busy}
                onPress={play?.onPress}>
                <GlassSurface
                  style={{
                    minHeight: 64,
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingHorizontal: 20,
                    paddingVertical: 10,
                    borderRadius: radii.round,
                    gap: 12,
                  }}>
                  <View style={{ flex: 1 }}>
                    <AppText variant='headline' numberOfLines={2}>
                      {selected.music.title}
                    </AppText>
                    <AppText variant='supporting' tone='dim' numberOfLines={2}>
                      {selected.music.artists.join(', ')}
                    </AppText>
                  </View>
                  {play?.plays ? (
                    <Symbol name='play' color={colors.ink} />
                  ) : (
                    <AppText variant='label' tone='dim'>
                      {play?.label ?? 'Unavailable'}
                    </AppText>
                  )}
                </GlassSurface>
              </Pressable>
            </View>
          ) : null}
        </View>
      )}
    </MusicActions>
  )
}

export function SpotlightStep({
  step,
  title,
  cover,
  position,
  menu,
  onStart,
  onboarding,
}: {
  readonly step: Step
  readonly title: string
  readonly cover: string | null
  readonly position: string | null
  readonly menu: ReadonlyArray<MenuItem>
  readonly onStart: () => void
  readonly onboarding: ReactNode
}) {
  if (step.kind === 'end')
    return (
      <EditorialPageView title="That's the walk." blocks={[]} position={null} menu={menu}>
        <Button label='Start over' onPress={onStart} />
      </EditorialPageView>
    )

  if (step.kind === 'intro')
    return (
      <EditorialPageView
        title={title}
        blocks={step.blocks}
        cover={cover}
        position={null}
        menu={menu}>
        {onboarding}
        <Button label='Start reading' variant='primary' onPress={onStart} />
      </EditorialPageView>
    )

  return (
    <EditorialPageView
      title={headingText(step.value.heading)}
      blocks={step.kind === 'moment' ? step.value.blocks : step.value.lead}
      lead={step.kind === 'moment' ? step.lead : []}
      position={position}
      menu={menu}
    />
  )
}
