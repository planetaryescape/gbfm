import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { useThemeColors } from '@/theme/colors'
import { TWEET_MAX_LENGTH } from '@/tweets/draft'

export function ComposerFooter({
  length,
  status,
  saveLabel,
  onSave,
}: {
  readonly length: number
  readonly status: { readonly tone: 'error' | 'success' | 'muted'; readonly text: string } | null
  readonly saveLabel: string | null
  readonly onSave: () => void
}) {
  const colors = useThemeColors()
  const remaining = TWEET_MAX_LENGTH - length
  const toneColor = { error: colors.error, success: colors.success, muted: colors.dim }

  return (
    <View
      style={{
        gap: 6,
        paddingVertical: 2,
      }}>
      {status ? (
        <AppText
          variant='supporting'
          accessibilityLiveRegion='polite'
          accessibilityRole={status.tone === 'error' ? 'alert' : undefined}
          style={{ color: toneColor[status.tone] }}>
          {status.text}
        </AppText>
      ) : null}
      <AppText
        variant='supporting'
        accessibilityLabel={`${remaining} characters remaining`}
        style={{ color: remaining < 0 ? colors.error : colors.dim }}>
        {remaining} characters left.
      </AppText>
      <View style={{ alignItems: 'flex-start' }}>
        {saveLabel ? <Button label={saveLabel} variant='quiet' onPress={onSave} /> : null}
      </View>
    </View>
  )
}
