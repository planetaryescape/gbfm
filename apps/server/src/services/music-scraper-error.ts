import { Data } from 'effect'

export class MusicScraperError extends Data.TaggedError('MusicScraperError')<{
  readonly message: string
  readonly provider: string
  readonly statusCode?: number
}> {}
