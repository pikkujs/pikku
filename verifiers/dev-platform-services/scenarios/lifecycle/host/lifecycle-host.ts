import { basename, dirname } from 'node:path'
import { LocalVariablesService } from '@pikku/core/services'
import {
  createScriptContent,
  getText,
  hasKey,
  putText,
} from '../src/script-content.js'

let queue: Promise<unknown> = Promise.resolve()

const log = (line: string): Promise<void> => {
  const file = new LocalVariablesService().get<string>('PIKKU_HOOK_LOG')
  if (!file) return Promise.resolve()
  const store = createScriptContent(dirname(file))
  const key = basename(file)
  const next = queue.then(async () => {
    const previous = (await hasKey(store, 'hooks', key))
      ? await getText(store, 'hooks', key)
      : ''
    await putText(store, 'hooks', key, `${previous}${line}\n`)
  })
  queue = next.catch(() => {})
  return next
}

/**
 * A host module with only a server lifecycle, stacked after
 * platform-services.ts. A plain object rather than `pikkuServerLifecycle`, so
 * the runs that do not name it still find the app's own lifecycle.
 */
export const serverLifecycle = {
  beforeStart: () => log('host:beforeStart'),
  // PIKKU_HOST_FAIL_STOP makes it fail, to show the rest of shutdown still runs.
  // PIKKU_HOST_SLOW_STOP makes it log and take a moment, so a second signal can
  // arrive while shutdown is still running.
  beforeStop: async () => {
    const variables = new LocalVariablesService()
    if (variables.get<string>('PIKKU_HOST_SLOW_STOP')) {
      await log('host:beforeStop')
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
    if (variables.get<string>('PIKKU_HOST_FAIL_STOP')) {
      throw new Error('host beforeStop failed')
    }
  },
  afterStop: () => log('host:afterStop'),
}
