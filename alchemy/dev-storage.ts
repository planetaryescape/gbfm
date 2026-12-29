import * as Cloudflare from '@alchemy.run/cloudflare'

export const useProductionStorage = (target: string | undefined, isLocalDev: boolean): boolean => {
  if (target === undefined) return false

  if (target !== 'prod') throw new Error('GBFM_DEV_REMOTE must be prod when set')

  if (!isLocalDev) throw new Error('GBFM_DEV_REMOTE is only supported by alchemy dev')

  return true
}

export const scheduledJobs = (
  target: string | undefined,
  isLocalDev: boolean,
  crons: Array<string>,
): Array<string> => (useProductionStorage(target, isLocalDev) ? [] : crons)

export const productionStorage = () => ({
  db: Cloudflare.D1.Database.lookup({ databaseId: 'b362a006-e543-4b65-bac2-0012d9297818' }),
  userContent: Cloudflare.R2.Bucket.lookup({ name: 'gbfm-usercontent-prod-2qaxujeklu4sdgz5' }),
  mixes: Cloudflare.R2.Bucket.lookup({ name: 'gbfm-mixes-prod-krgzgvi7bpxoobjx' }),
  socialCards: Cloudflare.R2.Bucket.lookup({ name: 'gbfm-socialcards-prod-qxcxahlvj7hdyq52' }),
  sitemap: Cloudflare.KV.Namespace.lookup({ namespaceId: 'e16adeb2950a4a3bb239143766e75f3a' }),
})
