import type { TextStyle } from 'react-native'

import { fonts } from './fonts'

export const textStyles = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700', letterSpacing: -0.6 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700', letterSpacing: -0.5 },
  section: { fontSize: 20, lineHeight: 25, fontWeight: '600', letterSpacing: -0.2 },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 17, lineHeight: 22, fontWeight: '400' },
  supporting: { fontSize: 15, lineHeight: 20, fontWeight: '400' },
  label: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  wordmark: { fontSize: 20, lineHeight: 26, fontFamily: fonts.monoSemiBold, letterSpacing: -0.8 },
  mixNumber: { fontSize: 30, lineHeight: 36, fontFamily: fonts.monoSemiBold, letterSpacing: -2 },
  timestamp: { fontSize: 13, lineHeight: 18, fontFamily: fonts.mono },
} as const satisfies Record<string, TextStyle>

export type TextVariant = keyof typeof textStyles
