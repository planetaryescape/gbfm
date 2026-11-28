import { SiteMetadata } from '@gbfm/site-metadata'
import { Option, Schema } from 'effect'

import { apiRequest } from '../api'
import { loadIdentity } from './identity'

export const loadEditorialData = async (request: Request, slug: string) => {
  const encodedSlug = encodeURIComponent(slug)

  const [identity, response, metadata] = await Promise.all([
    loadIdentity(request),
    apiRequest(request, `/api/content/posts/editorials/${encodedSlug}`, {
      method: 'GET',
    }).catch(() => null),
    apiRequest(request, `/api/site-metadata/editorial/${encodedSlug}`, { method: 'GET' })
      .then(async (response) => {
        if (!response.ok) return null

        return Option.getOrNull(Schema.decodeUnknownOption(SiteMetadata)(await response.json()))
      })
      .catch(() => null),
  ])

  return { identity, response, metadata }
}
