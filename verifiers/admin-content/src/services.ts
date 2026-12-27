import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { LocalContent } from '@pikku/core/services/local-content'
import { LocalMetaService } from '@pikku/core/services/local-meta'

/** Where this run's files live; removed by the test when it ends. */
export const contentRoot = mkdtempSync(join(tmpdir(), 'pikku-admin-content-'))

const pikkuDir = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../.pikku'
)

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const { logger, variables, secrets, schema } = existingServices
    return {
      config,
      logger,
      variables,
      secrets,
      schema,
      metaService: new LocalMetaService(pikkuDir),
      content: new LocalContent(
        {
          localFileUploadPath: contentRoot,
          uploadUrlPrefix: '/upload',
          assetUrlPrefix: '/content',
          server: 'http://localhost:4000',
        },
        logger,
        randomBytes(32).toString('base64url')
      ),
    }
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
