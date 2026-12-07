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
    'Lists one level of a declared bucket: the folders directly below the prefix, with how many files each holds, and the files directly in it, each with the side it is stored on.',
  tags: ['admin:content'],
  expose: true,
  scopes: ['admin:content:read'],
  func: async ({ content, metaService }, { bucket, prefix, visibility }) => {
    const store = requireContent(content)
    requireDeclaredBucket(await readProjectContentConfig(metaService), bucket)
    const folder = folderPrefix(prefix)
    const keysBySide: Partial<Record<ContentSide, string[]>> = {}
    for (const side of sidesFor(visibility)) {
      keysBySide[side] = await store.listFilesByPrefix(bucket, folder, side)
    }
    return { bucket, prefix: folder, ...groupFolder(folder, keysBySide) }
  },
})
