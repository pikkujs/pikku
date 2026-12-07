import { pikkuFunc } from '#pikku/addon/function'
import {
  readProjectContentConfig,
  requireContent,
  requireDeclaredBucket,
} from '../lib/content-store.js'
import type { ContentSide } from '../lib/content-store.js'

const LINK_LIFETIME_SECONDS = 3600

export const contentDownloadUrl = pikkuFunc<
  { bucket: string; key: string; visibility?: ContentSide },
  { url: string; expiresInSeconds: number | null }
>({
  title: 'Get a Content Download Link',
  description:
    'Returns a link to one stored file: signed and valid for an hour on the private side, the plain public link on the public side.',
  tags: ['admin:content'],
  expose: true,
  scopes: ['admin:content:read'],
  func: async ({ content, metaService }, { bucket, key, visibility }) => {
    const store = requireContent(content)
    requireDeclaredBucket(await readProjectContentConfig(metaService), bucket)
    const side = visibility ?? 'private'
    const url = await store.getDownloadURL({
      bucket,
      key,
      visibility: side,
      expiresInSeconds: LINK_LIFETIME_SECONDS,
    })
    return {
      url,
      expiresInSeconds: side === 'private' ? LINK_LIFETIME_SECONDS : null,
    }
  },
})
