import type { ContentFileInfo } from '@pikku/core/services'
import { pikkuFunc } from '#pikku/addon/function'
import {
  folderPrefix,
  groupFolder,
  readProjectContentConfig,
  requireContent,
  requireDeclaredBucket,
  sidesFor,
  type ContentFileEntry,
  type ContentFolderEntry,
} from '../lib/content-store.js'
import type { ContentSide } from '../lib/content-store.js'

export type ContentListFolderInput = {
  bucket: string
  /** The folder to list, `''` for the top of the bucket. */
  prefix?: string
  /** One side only; both when left out. */
  visibility?: ContentSide
}

export type ContentListFolderOutput = {
  bucket: string
  prefix: string
  folders: ContentFolderEntry[]
  files: ContentFileEntry[]
}

export const contentListFolder = pikkuFunc<
  ContentListFolderInput,
  ContentListFolderOutput
>({
  title: 'List a Content Folder',
  description:
    'Lists one level of a declared bucket: the folders directly below the prefix, with how many files and bytes each holds and when it last changed, and the files directly in it, each with the side it is stored on, its size, when it last changed and its content type.',
  tags: ['admin:content'],
  expose: true,
  scopes: ['admin:content:read'],
  func: async ({ content, metaService }, { bucket, prefix, visibility }) => {
    const store = requireContent(content)
    requireDeclaredBucket(await readProjectContentConfig(metaService), bucket)
    const folder = folderPrefix(prefix)
    const filesBySide: Partial<Record<ContentSide, ContentFileInfo[]>> = {}
    for (const side of sidesFor(visibility)) {
      filesBySide[side] = await store.listFileInfoByPrefix(bucket, folder, side)
    }
    return { bucket, prefix: folder, ...groupFolder(folder, filesBySide) }
  },
})
