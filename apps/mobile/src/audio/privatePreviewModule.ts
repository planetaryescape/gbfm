import { requireOptionalNativeModule } from 'expo'

import { isCoordinatedPrivatePreviewNative } from './privatePreviewAccess'
import type { PrivatePreviewNative } from './privatePreviewNative'

export const privatePreviewNative = () => {
  const native = requireOptionalNativeModule<PrivatePreviewNative>('PrivatePreview')

  if (!isCoordinatedPrivatePreviewNative(native)) return null

  return native
}
