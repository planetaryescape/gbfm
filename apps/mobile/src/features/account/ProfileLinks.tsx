import { useState } from 'react'

import { Chip, ChipGroup } from '@/components/Chip'
import { TextField } from '@/components/TextField'

import { type LinkDraft, linkLabels, linkPlatforms } from './profileDraft'
import { TextLink } from './TextLink'

export function ProfileLinks({
  links,
  onChange,
}: {
  readonly links: ReadonlyArray<LinkDraft>
  readonly onChange: (links: ReadonlyArray<LinkDraft>) => void
}) {
  const [adding, setAdding] = useState(false)
  const unused = linkPlatforms.filter((name) => !links.some(({ platform }) => platform === name))

  return (
    <>
      {links.map((link, index) => (
        <TextField
          key={link.platform}
          label={linkLabels[link.platform]}
          placeholder='Paste the link. Leave empty to remove it.'
          value={link.url}
          onChangeText={(url) => onChange(links.with(index, { ...link, url }))}
          autoCapitalize='none'
          autoCorrect={false}
          keyboardType='url'
          textContentType='URL'
        />
      ))}
      {adding ? (
        <ChipGroup>
          {unused.map((platform) => (
            <Chip
              key={platform}
              label={linkLabels[platform]}
              onPress={() => {
                onChange([...links, { platform, url: '' }])
                setAdding(false)
              }}
            />
          ))}
        </ChipGroup>
      ) : unused.length > 0 ? (
        <TextLink label='Add a link' onPress={() => setAdding(true)} />
      ) : null}
    </>
  )
}
