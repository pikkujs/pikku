import { BadRequestError, MissingServiceError } from '@pikku/core/errors'
import type {
  ContentFileInfo,
  ContentService,
  MetaService,
} from '@pikku/core/services'

/**
 * The side of the store a file lives on: `private` files open only through a
 * signed, expiring link, `public` ones at a plain link anyone can open.
 */
export type ContentSide = 'private' | 'public'

/** Both sides of the store, in the order a listing reports them. */
export const CONTENT_SIDES: readonly ContentSide[] = ['private', 'public']

/**
 * The project's `content` block as `pikku.config.json` declares it: every
 * bucket, which backends may use each one, and the largest file one upload may
 * hold.
 */
export type ProjectContentConfig = {
  /** False when the project's config could not be read from here. */
  known: boolean
  buckets: string[]
  sizeLimit: string | null
  backendsByBucket: Record<string, string[]>
}

const UNKNOWN_CONFIG: ProjectContentConfig = {
  known: false,
  buckets: [],
  sizeLimit: null,
  backendsByBucket: {},
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []

/**
 * `readProjectFile` resolves against the directory above the metadata root,
 * which is the project root when the server loads the shared `.pikku` tree and
 * `.pikku/backends` when it loads one backend's own tree, hence two places.
 */
const CONFIG_CANDIDATES = ['pikku.config.json', '../../pikku.config.json']

export const parseProjectContentConfig = (
  source: string
): ProjectContentConfig | null => {
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  if (!('content' in parsed) && !('backends' in parsed)) return null
  const content = isRecord(parsed.content) ? parsed.content : {}
  const buckets = strings(content.buckets)
  const backendsByBucket: Record<string, string[]> = Object.fromEntries(
    buckets.map((bucket) => [bucket, [] as string[]])
  )
  if (isRecord(parsed.backends)) {
    for (const [name, backend] of Object.entries(parsed.backends)) {
      const used = isRecord(backend) && isRecord(backend.content)
      if (!used) continue
      for (const bucket of strings(
        (backend.content as Record<string, unknown>).buckets
      )) {
        backendsByBucket[bucket]?.push(name)
      }
    }
  }
  return {
    known: true,
    buckets,
    sizeLimit: typeof content.sizeLimit === 'string' ? content.sizeLimit : null,
    backendsByBucket,
  }
}

/**
 * Reads the project's content configuration through the host's metadata
 * service. A deployed stage that ships no `pikku.config.json` answers
 * `known: false`, which is not the same as a project with no buckets.
 */
export const readProjectContentConfig = async (
  metaService: MetaService | undefined
): Promise<ProjectContentConfig> => {
  if (!metaService) return UNKNOWN_CONFIG
  for (const candidate of CONFIG_CANDIDATES) {
    const source = await metaService.readProjectFile(candidate)
    if (source === null) continue
    const config = parseProjectContentConfig(source)
    if (config) return config
  }
  return UNKNOWN_CONFIG
}

export const requireContent = (
  content: ContentService | undefined
): ContentService => {
  if (!content) {
    throw new MissingServiceError(
      'No content service is wired. Register a ContentService on singleton services to manage stored files from here.'
    )
  }
  return content
}

/**
 * Every bucket-addressed admin call names a bucket the project declares. The
 * addon holds the whole store, so this is what keeps it to the folders the
 * project actually uses.
 */
export const requireDeclaredBucket = (
  config: ProjectContentConfig,
  bucket: string
): void => {
  if (!config.known) {
    throw new BadRequestError(
      "This project's content configuration cannot be read here, so no bucket can be opened."
    )
  }
  if (!config.buckets.includes(bucket)) {
    throw new BadRequestError(
      `'${bucket}' is not a bucket this project declares (${config.buckets.join(', ') || 'none'}).`
    )
  }
}

/** A prefix that names a folder: no leading slash, one trailing slash. */
export const folderPrefix = (prefix: string | undefined): string => {
  const trimmed = (prefix ?? '').replace(/^\/+/, '').replace(/\/+$/, '')
  return trimmed ? `${trimmed}/` : ''
}

export const sidesFor = (
  visibility: ContentSide | undefined
): readonly ContentSide[] => (visibility ? [visibility] : CONTENT_SIDES)

export type ContentFolderEntry = {
  /** The folder's own name, the last segment. */
  name: string
  /** The prefix that lists it, ending in `/`. */
  prefix: string
  /** Files anywhere below it. */
  files: number
  /** Of those, the ones on the public side. */
  publicFiles: number
  /** Bytes held by every file below it. */
  size: number
  /** When the most recently changed file below it changed, ISO 8601. */
  lastModified: string
}

export type ContentFileEntry = {
  /** The file's own name, the last segment of its key. */
  name: string
  /** Its key, relative to the bucket. */
  key: string
  visibility: ContentSide
  /** Bytes. */
  size: number
  /** When it last changed, ISO 8601. */
  lastModified: string
  /** The store's own content type, or one guessed from the extension; absent when unknown. */
  contentType?: string
}

/** The later of two ISO 8601 timestamps. */
export const latestOf = (a: string | null, b: string): string =>
  a !== null && a > b ? a : b

export type ContentFolderListing = {
  folders: ContentFolderEntry[]
  files: ContentFileEntry[]
}

/**
 * Groups keys under one folder into the folders directly below it and the
 * files directly in it, the way a file browser shows one level.
 */
export const groupFolder = (
  prefix: string,
  filesBySide: Partial<Record<ContentSide, ContentFileInfo[]>>
): ContentFolderListing => {
  const folders = new Map<string, ContentFolderEntry>()
  const files: ContentFileEntry[] = []
  for (const visibility of CONTENT_SIDES) {
    for (const { key, size, lastModified, contentType } of filesBySide[
      visibility
    ] ?? []) {
      if (!key.startsWith(prefix)) continue
      const rest = key.slice(prefix.length)
      const slash = rest.indexOf('/')
      if (slash === -1) {
        if (rest) {
          files.push({
            name: rest,
            key,
            visibility,
            size,
            lastModified,
            ...(contentType ? { contentType } : {}),
          })
        }
        continue
      }
      const name = rest.slice(0, slash)
      const entry = folders.get(name) ?? {
        name,
        prefix: `${prefix}${name}/`,
        files: 0,
        publicFiles: 0,
        size: 0,
        lastModified,
      }
      entry.files++
      entry.size += size
      entry.lastModified = latestOf(entry.lastModified, lastModified)
      if (visibility === 'public') entry.publicFiles++
      folders.set(name, entry)
    }
  }
  return {
    folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name)),
    files: files.sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.visibility.localeCompare(b.visibility)
    ),
  }
}
