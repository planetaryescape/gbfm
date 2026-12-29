export const publishedOnly = <T extends { readonly draft: boolean }>(items: ReadonlyArray<T>) =>
  items.filter((item) => !item.draft)
