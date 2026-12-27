import { join, resolve } from 'node:path'
import type { Logger, SecretService } from '@pikku/core/services'
import type { LocalContentConfig } from '@pikku/core/services/local-content'
import {
  LocalContent,
  parseContentSizeLimit,
} from '@pikku/core/services/local-content'
import type { PikkuCLIInput } from '../../types/config.js'

/**
 * The settings one server resolves: the directory and size limit from the root
 * `content` block, the route prefixes from the served backend's. `createConfig`
 * may return any of them.
 */
export type ContentSettings = {
  contentPath?: string
  sizeLimit?: string
  uploadUrlPrefix?: string
  assetUrlPrefix?: string
}

type RootContent = PikkuCLIInput['content']
type BackendContent = { uploadUrlPrefix?: string; assetUrlPrefix?: string }

/**
 * `pikku dev` and `pikku serve` build the content service themselves, so its
 * settings have to come from the project. The `pikku.config.json` block is the
 * one a project writes; a key set in `createConfig` wins, as it is computed at
 * boot and can differ per stage.
 */
export const resolveLocalContentConfig = ({
  appContent,
  rootContent,
  backendContent,
  rootDir,
  runtimeDir,
  server,
  imageBytes = 0,
}: {
  appContent: ContentSettings | undefined
  rootContent: RootContent | undefined
  backendContent: BackendContent | undefined
  rootDir: string
  runtimeDir: string | undefined
  server: string
  /** The largest `maxBytes` of a collection's image field: an upload of that size has to fit. */
  imageBytes?: number
}): LocalContentConfig => {
  // An app key left undefined must not wipe out the project's value.
  const settings: ContentSettings = {
    contentPath: rootContent?.contentPath,
    sizeLimit: rootContent?.sizeLimit,
    uploadUrlPrefix: backendContent?.uploadUrlPrefix,
    assetUrlPrefix: backendContent?.assetUrlPrefix,
  }
  for (const [key, value] of Object.entries(appContent ?? {})) {
    if (value !== undefined) (settings as Record<string, unknown>)[key] = value
  }
  return {
    localFileUploadPath: settings.contentPath
      ? resolve(rootDir, settings.contentPath)
      : join(
          runtimeDir
            ? resolve(rootDir, runtimeDir)
            : join(rootDir, '.pikku-runtime'),
          'content'
        ),
    uploadUrlPrefix: settings.uploadUrlPrefix ?? '/upload',
    assetUrlPrefix: settings.assetUrlPrefix ?? '/assets',
    server,
    sizeLimit: widenedSizeLimit(settings.sizeLimit, imageBytes),
  }
}

/**
 * What a standalone build decides about content: the routes and the size
 * limit, or undefined when the project configures no `content`. Where files are
 * kept is not decided here — a compiled artifact keeps them under the data
 * directory its host names, like the database.
 */
export const resolveStandaloneContent = (input: {
  rootContent: RootContent | undefined
  backendContent: BackendContent | undefined
  imageBytes?: number
}) => {
  if (!input.rootContent) return undefined
  const { uploadUrlPrefix, assetUrlPrefix, sizeLimit } =
    resolveLocalContentConfig({
      appContent: undefined,
      rootDir: '',
      runtimeDir: undefined,
      server: '',
      ...input,
    })
  return {
    uploadUrlPrefix,
    assetUrlPrefix,
    ...(sizeLimit ? { sizeLimit } : {}),
  }
}

/**
 * The content service `pikku dev` and `pikku serve` hand the app, with the
 * config the HTTP server serves it from. The signing key is the project's
 * `PIKKU_CONTENT_SIGNING_KEY` secret: a missing one throws, never defaults.
 */
export const createLocalContent = async (
  input: Parameters<typeof resolveLocalContentConfig>[0],
  logger: Logger,
  secrets: SecretService
) => {
  const localContentConfig = resolveLocalContentConfig(input)
  const signingKey = await secrets.getSecret<string>(
    'PIKKU_CONTENT_SIGNING_KEY'
  )
  const localContent = new LocalContent(
    localContentConfig,
    logger,
    signingKey.reveal()
  )
  return { localContentConfig, localContent }
}

/** The limit, raised to hold the largest picture a collection takes. */
const widenedSizeLimit = (
  sizeLimit: string | undefined,
  imageBytes: number
): string | undefined => {
  const current = parseContentSizeLimit(sizeLimit ?? '1mb')
  return imageBytes > current ? `${imageBytes}b` : sizeLimit
}

/**
 * The most a collection's image field takes, read from the raw declaration in
 * \`db/collections.ts\`. Zero when it declares no image field.
 */
export const largestImageBytes = (
  declaration: Record<string, unknown> | null
): number => {
  let largest = 0
  for (const entry of Object.values(declaration ?? {})) {
    const edit = (entry as { edit?: unknown } | null)?.edit
    for (const field of Object.values(
      edit && typeof edit === 'object' ? edit : {}
    )) {
      const { input, maxBytes } = (field ?? {}) as {
        input?: unknown
        maxBytes?: unknown
      }
      if (input === 'image' && Number.isInteger(maxBytes)) {
        largest = Math.max(largest, maxBytes as number)
      }
    }
  }
  return largest
}

/**
 * The backend whose `content` block this process uses: the one named with
 * `--backend`, else the only one declared. Several declared and none named is
 * an error rather than a guess, because each backend keeps its own files.
 */
export const backendForContent = (
  backends: Record<string, { content?: BackendContent }> | undefined,
  named: string | undefined,
  command: string
): { name: string | undefined; content: BackendContent | undefined } => {
  const declared = Object.keys(backends ?? {})
  if (named) {
    if (!backends?.[named]) {
      throw new Error(
        `Unknown --backend '${named}'. Declared backends: ${declared.join(', ') || '(none)'}`
      )
    }
    return { name: named, content: backends[named]!.content }
  }
  if (declared.length > 1) {
    throw new Error(
      `${command} serves one backend and this project declares ${declared.length} (${declared.join(', ')}); name one with --backend.`
    )
  }
  const only = declared[0]
  return { name: only, content: only ? backends![only]!.content : undefined }
}
