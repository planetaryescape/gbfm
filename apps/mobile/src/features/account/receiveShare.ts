import { Effect } from 'effect'
import { randomUUID } from 'expo-crypto'
import { clearSharedPayloads, getSharedPayloads } from 'expo-sharing'

import {
  appendSharedText,
  CONTENT_MAX_LENGTH,
  emptyTweetDraft,
  parseSharedText,
  SharedContentInvalid,
} from '@/tweets/draft'
import { restoreTweetDraft, saveTweetDraft } from '@/tweets/draftStorage'

import { incomingShare } from './incomingShare'

export const readShare = Effect.try({
  try: getSharedPayloads,
  catch: () =>
    new SharedContentInvalid({
      message: 'Could not read this share. Return to the other app and share again.',
    }),
}).pipe(Effect.flatMap(parseSharedText), Effect.map(incomingShare))

export const finishShare = Effect.try({
  try: clearSharedPayloads,
  catch: () => new SharedContentInvalid({ message: 'Could not finish this share. Try again.' }),
})

export const saveShareToDraft = Effect.fn('IncomingShare.saveToDraft')(function* (
  identity: string,
  text: string,
) {
  const stored = yield* restoreTweetDraft(identity)
  const draft = appendSharedText(stored ?? emptyTweetDraft(randomUUID()), text)

  if (draft.text.length > CONTENT_MAX_LENGTH)
    return yield* new SharedContentInvalid({
      message:
        'Your existing draft and this share are too long together. Finish your draft first, then share again.',
    })

  yield* saveTweetDraft(identity, draft)

  return yield* Effect.try({
    try: clearSharedPayloads,
    catch: () =>
      new SharedContentInvalid({
        message: 'The share was saved to your draft. Open the draft to continue.',
      }),
  })
})
