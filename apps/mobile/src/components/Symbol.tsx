import { SymbolView, type SymbolViewProps, type SymbolWeight } from 'expo-symbols'
import type { ColorValue } from 'react-native'

const symbol = <
  Ios extends Extract<SymbolViewProps['name'], string>,
  Android extends NonNullable<Exclude<SymbolViewProps['name'], string>['android']>,
>(
  ios: Ios,
  android: Android,
) => ({ ios, android, web: android })

const symbols = {
  add: symbol('plus', 'add'),
  back: symbol('chevron.left', 'chevron_left'),
  check: symbol('checkmark', 'check'),
  chevron: symbol('chevron.right', 'chevron_right'),
  close: symbol('xmark', 'close'),
  collapse: symbol('arrow.down.right.and.arrow.up.left', 'close_fullscreen'),
  filter: symbol('line.3.horizontal.decrease', 'filter_list'),
  list: symbol('list.bullet', 'list'),
  more: symbol('ellipsis', 'more_horiz'),
  next: symbol('forward.fill', 'fast_forward'),
  offline: symbol('wifi.slash', 'wifi_off'),
  pause: symbol('pause.fill', 'pause'),
  person: symbol('person.fill', 'person'),
  play: symbol('play.fill', 'play_arrow'),
  previous: symbol('backward.fill', 'fast_rewind'),
  search: symbol('magnifyingglass', 'search'),
  share: symbol('square.and.arrow.up', 'ios_share'),
  write: symbol('square.and.pencil', 'edit_square'),
}

export type SymbolName = keyof typeof symbols

export function Symbol({
  name,
  color,
  size = 20,
  weight = 'semibold',
}: {
  readonly name: SymbolName
  readonly color: ColorValue
  readonly size?: number
  readonly weight?: SymbolWeight
}) {
  return (
    <SymbolView
      name={symbols[name]}
      tintColor={color}
      size={size}
      weight={weight}
      accessibilityElementsHidden
      importantForAccessibility='no-hide-descendants'
    />
  )
}
