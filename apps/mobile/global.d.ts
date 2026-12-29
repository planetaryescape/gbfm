/// <reference types="nativewind/types" />

declare module '*.css'

declare module '*.ttf'

declare module '*.png' {
  const source: number

  export default source
}

declare module '*.jpg' {
  const source: number

  export default source
}

declare module '@react-native-masked-view/masked-view' {
  import type { ReactElement, ReactNode } from 'react'
  import type { ViewProps } from 'react-native'

  export default function MaskedView(
    props: ViewProps & { readonly maskElement: ReactElement; readonly children?: ReactNode },
  ): ReactElement
}
