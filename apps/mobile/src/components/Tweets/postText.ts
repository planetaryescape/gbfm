import type { TextStyle } from 'react-native'

export const postText = {
  lead: { fontSize: 20, lineHeight: 27, fontWeight: '600', letterSpacing: -0.2 },
  body: { fontSize: 17, lineHeight: 25, fontWeight: '400' },
  supporting: { fontSize: 15, lineHeight: 21, fontWeight: '400' },
} satisfies Record<string, TextStyle>

export type PostScale = keyof typeof postText
