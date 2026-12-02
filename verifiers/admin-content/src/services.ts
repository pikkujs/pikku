import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import {
  ConsoleLogger,
  LocalSecretService,
  LocalVariablesService,
} from '@pikku/core/services'
import { LocalContent } from '@pikku/core/services/local-content'
import { LocalMetaService } from '@pikku/core/services/local-meta'
import { CFWorkerSchemaService } from '@pikku/schema-cfworker'

/** Where this run's files live; removed by the test when it ends. */
export const contentRoot = mkdtempSync(join(tmpdir(), 'pikku-admin-content-'))

const pikkuDir = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../.pikku'
)

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(async (config) => {
  const variables = new LocalVariablesService()
  const logger = new ConsoleLogger()
  return {
    config,
    logger,
    variables,
    secrets: new LocalSecretService(variables),
    schema: new CFWorkerSchemaService(logger),
    metaService: new LocalMetaService(pikkuDir),
    content: new LocalContent(
      {
        localFileUploadPath: contentRoot,
        uploadUrlPrefix: '/upload',
        assetUrlPrefix: '/content',
        server: 'http://localhost:4000',
      },
      logger,
      { encode: async () => 'signed', decode: async () => ({}) } as never
    ),
  }
})

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
