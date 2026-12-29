import type { Miniflare } from 'miniflare'

import type { R2BucketCapability } from '@/services/storage/r2-object-store-client'

export const testR2Bucket = (
  bucket: Awaited<ReturnType<Miniflare['getR2Bucket']>>,
): R2BucketCapability => ({
  get: async (key, options) => {
    const object = await bucket.get(key, options)

    if (object === null) return null

    const reader = object.body.getReader()

    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const chunk = await reader.read()

        if (chunk.done) controller.close()
        else if (chunk.value instanceof Uint8Array) controller.enqueue(chunk.value)
        else controller.error(new Error('Expected R2 object bytes'))
      },
      cancel: () => reader.cancel(),
    })

    return {
      key: object.key,
      size: object.size,
      uploaded: object.uploaded,
      customMetadata: object.customMetadata ?? {},
      body,
    }
  },
  head: (key) => bucket.head(key),
  put: (key, body, options) => bucket.put(key, body, options),
  delete: (key) => bucket.delete(key),
  list: (options) => bucket.list(options),
  createMultipartUpload: (key, options) => bucket.createMultipartUpload(key, options),
  resumeMultipartUpload: (key, uploadId) => bucket.resumeMultipartUpload(key, uploadId),
})
