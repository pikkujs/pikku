import { BadRequestError } from '@pikku/core/errors'
import { pikkuFunc } from '#pikku/addon/function'
import {
  folderPrefix,
  readProjectContentConfig,
  requireContent,
  requireDeclaredBucket,
  sidesFor,
} from '../lib/content-store.js'
import type { ContentSide } from '../lib/content-store.js'

export const contentDeleteFolder = pikkuFunc<
  { bucket: string; prefix: string; visibility?: ContentSide },
  { deleted: number }
>({
  title: 'Delete a Stored Folder',
  description:
    'Deletes every file under one folder of a declared bucket, on one side or both, and says how many went. Refuses the top of a bucket.',
  tags: ['admin:content'],
  expose: true,
  scopes: ['admin:content:manage'],
  func: async ({ content, metaService }, { bucket, prefix, visibility }) => {
    const store = requireContent(content)
    requireDeclaredBucket(await readProjectContentConfig(metaService), bucket)
    const folder = folderPrefix(prefix)
    if (!folder) {
      throw new BadRequestError(
        'Name a folder to delete. The top of a bucket is not a folder.'
      )
    }
    let deleted = 0
    for (const side of sidesFor(visibility)) {
      deleted += await store.deleteByPrefix(bucket, folder, side)
    }
    return { deleted }
  },
})
