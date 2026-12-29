import { DateTimePicker } from '@expo/ui/community/datetime-picker'
import { useState } from 'react'
import { Platform, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { useIsDark, useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

import { longDate, timeOfDay } from './reminderDate'

type DateFieldProps = {
  readonly date: Date
  readonly onChange: (date: Date) => void
}

function DateDialogs({ date, onChange }: DateFieldProps) {
  const isDark = useIsDark()
  const [earliest] = useState(() => new Date(Math.min(date.getTime(), Date.now())))
  const [open, setOpen] = useState<'date' | 'time' | null>(null)

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <Button
        label={longDate(date)}
        accessibilityLabel={`Change the day, ${longDate(date)}`}
        onPress={() => setOpen('date')}
      />
      <Button
        label={timeOfDay(date)}
        accessibilityLabel={`Change the time, ${timeOfDay(date)}`}
        onPress={() => setOpen('time')}
      />
      {open ? (
        <DateTimePicker
          value={date}
          mode={open}
          minimumDate={earliest}
          themeVariant={isDark ? 'dark' : 'light'}
          onValueChange={(_event, next) => {
            setOpen(null)
            onChange(next)
          }}
          onDismiss={() => setOpen(null)}
        />
      ) : null}
    </View>
  )
}

function InlineDate({ date, onChange }: DateFieldProps) {
  const colors = useThemeColors()
  const isDark = useIsDark()
  const [earliest] = useState(() => new Date(Math.min(date.getTime(), Date.now())))

  return (
    <DateTimePicker
      value={date}
      mode='datetime'
      display='compact'
      minimumDate={earliest}
      accentColor={colors.tint}
      themeVariant={isDark ? 'dark' : 'light'}
      onValueChange={(_event, next) => onChange(next)}
    />
  )
}

export function ReminderDateField({
  error,
  ...field
}: DateFieldProps & { readonly error: string | null }) {
  const colors = useThemeColors()

  return (
    <View style={{ gap: 6 }}>
      <View
        style={{
          gap: 6,
          alignItems: 'flex-start',
          borderRadius: radii.field,
          backgroundColor: colors.fill,
          paddingHorizontal: 14,
          paddingVertical: 9,
        }}>
        <AppText variant='caption' tone='dim'>
          Remind me
        </AppText>
        {Platform.OS === 'ios' ? <InlineDate {...field} /> : <DateDialogs {...field} />}
      </View>
      {error ? (
        <AppText variant='supporting' tone='error' accessibilityRole='alert'>
          {error}
        </AppText>
      ) : null}
    </View>
  )
}
