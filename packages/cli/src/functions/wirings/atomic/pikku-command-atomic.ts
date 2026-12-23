import { join } from 'node:path'
import { rm } from 'node:fs/promises'
import { pikkuSessionlessFunc } from '#pikku/function'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { serializeAtomicFunctions } from './serialize-atomic.js'

export const pikkuAtomicFunctions = pikkuSessionlessFunc<void, void>({
  func: async ({ logger, config, getInspectorState }) => {
    const { atomicFunctions } = await getInspectorState()
    const file = join(config.outDir, 'atomic', 'pikku-atomic.gen.ts')
    if (!atomicFunctions?.length) {
      await rm(file, { force: true })
      return
    }
    await writeFileInDir(
      logger,
      file,
      serializeAtomicFunctions(file, atomicFunctions, config.packageMappings)
    )
  },
})
