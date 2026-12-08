import { generateKeyPairSync } from 'node:crypto'

import { Redacted } from 'effect'

const keyPair = generateKeyPairSync('ec', { namedCurve: 'P-256' })

export const appleMusicPublicKey = keyPair.publicKey

export const appleMusicCredentials = {
  teamId: 'AAAAAAAAAA',
  keyId: 'BBBBBBBBBB',
  privateKey: Redacted.make(keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' })),
}

export const appleMusicAlbum = {
  id: '77742591',
  type: 'albums',
  attributes: {
    name: '-1',
    artistName: 'gel:',
    artwork: {
      url: 'https://is1-ssl.mzstatic.com/image/cover/{w}x{h}bb.jpg',
    },
  },
}
