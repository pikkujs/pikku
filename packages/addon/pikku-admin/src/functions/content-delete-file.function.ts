import { BadRequestError } from '@pikku/core/errors'
import { pikkuFunc } from '#pikku/addon/function'
import {
  readProjectContentConfig,
  requireContent,
  requireDeclaredBucket,
} from '../lib/content-store.js'
import type { ContentSide } from '../lib/content-store.js'

export const contentDeleteFile = pikkuFunc<
  { bucket: string; key: string; visibility?: ContentSide },
  { deleted: boolean }
>({
  title: 'Delete a Stored File',
  description:
    'Deletes one file from a declared bucket. Reports deleted: false when the store could not delete it, rather than throwing.',
  tags: ['admin:content'],
  expose: true,
  scopes: ['admin:content:manage'],
  func: async ({ content, metaService }, { bucket, key, visibility }) => {
    const store = requireContent(content)
    requireDeclaredBucket(await readProjectContentConfig(metaService), bucket)
    if (!key || key.endsWith('/')) {
      throw new BadRequestError('Name one file to delete, not a folder.')
    }
    return {
      deleted: await store.deleteFile({
        bucket,
        key,
        visibility: visibility ?? 'private',
      }),
    }
  },
})
