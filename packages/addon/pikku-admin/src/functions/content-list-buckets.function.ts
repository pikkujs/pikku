import { pikkuFunc } from '#pikku/addon/function'
import {
  CONTENT_SIDES,
  latestOf,
  readProjectContentConfig,
} from '../lib/content-store.js'
import type { ContentSide } from '../lib/content-store.js'

export type ContentBucketSummary = {
  name: string
  /** The backends whose `content.buckets` list it. Empty means none uses it. */
  backends: string[]
  /** False when the store refused to list it; `problem` says why. */
  reachable: boolean
  problem: string | null
  files: number
  /** Files on the public side, which anyone holding the link can open. */
  publicFiles: number
  /** Bytes held by every file in it, both sides. */
  totalSize: number
  /** When the most recently changed file changed, ISO 8601; null when empty. */
  lastModified: string | null
}

export type ContentListBucketsOutput = {
  /** False when no content service is wired. */
  available: boolean
  /** False when the project's `pikku.config.json` cannot be read from here. */
  configKnown: boolean
  /** The largest file one upload may hold, as configured (`10mb`). */
  sizeLimit: string | null
  buckets: ContentBucketSummary[]
}

export const contentListBuckets = pikkuFunc<null, ContentListBucketsOutput>({
  title: 'List Content Buckets',
  description:
    "Lists the buckets the project's content configuration declares, with which backends use each, how many files and bytes each holds on its private and public side, when it last changed, and whether the store could be reached.",
  tags: ['admin:content'],
  expose: true,
  scopes: ['admin:content:read'],
  func: async ({ content, metaService }) => {
    const config = await readProjectContentConfig(metaService)
    const base = {
      available: Boolean(content),
      configKnown: config.known,
      sizeLimit: config.sizeLimit,
    }
    if (!content) {
      return {
        ...base,
        buckets: config.buckets.map((name) => ({
          name,
          backends: config.backendsByBucket[name] ?? [],
          reachable: false,
          problem: 'No content service is wired.',
          files: 0,
          publicFiles: 0,
          totalSize: 0,
          lastModified: null,
        })),
      }
    }
    const buckets = await Promise.all(
      config.buckets.map(async (name): Promise<ContentBucketSummary> => {
        const backends = config.backendsByBucket[name] ?? []
        const list = (visibility: ContentSide) =>
          content.listFileInfoByPrefix(name, '', visibility)
        try {
          const [privateFiles, publicFiles] = await Promise.all(
            CONTENT_SIDES.map((side) => list(side))
          )
          const all = [...privateFiles!, ...publicFiles!]
          return {
            name,
            backends,
            reachable: true,
            problem: null,
            files: all.length,
            publicFiles: publicFiles!.length,
            totalSize: all.reduce((sum, file) => sum + file.size, 0),
            lastModified: all.reduce<string | null>(
              (latest, file) => latestOf(latest, file.lastModified),
              null
            ),
          }
        } catch (error) {
          return {
            name,
            backends,
            reachable: false,
            problem: error instanceof Error ? error.message : String(error),
            files: 0,
            publicFiles: 0,
            totalSize: 0,
            lastModified: null,
          }
        }
      })
    )
    return { ...base, buckets }
  },
})
