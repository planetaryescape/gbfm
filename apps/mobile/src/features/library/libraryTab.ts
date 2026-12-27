export type LibraryTab = 'saved' | 'to-hear' | 'reminders'

export const libraryTabs: ReadonlyArray<{ readonly value: LibraryTab; readonly label: string }> = [
  { value: 'saved', label: 'Saved' },
  { value: 'to-hear', label: 'To hear' },
  { value: 'reminders', label: 'Reminders' },
]

export const libraryTabFrom = (value: string | undefined): LibraryTab =>
  libraryTabs.find((tab) => tab.value === value)?.value ?? 'saved'
