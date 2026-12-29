export const stableHash = (value: string): number => {
  let hash = 5381

  for (const character of value) hash = (hash * 33 + (character.codePointAt(0) ?? 0)) >>> 0

  return hash
}
