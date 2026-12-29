import { spacing } from '@/theme/shape'

import { AppText } from './AppText'

export function SectionTitle({ children }: { readonly children: string }) {
  return (
    <AppText variant='section' style={{ paddingTop: spacing.section, paddingBottom: 6 }}>
      {children}
    </AppText>
  )
}
