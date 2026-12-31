import { basename, dirname } from 'node:path'
import { LocalVariablesService } from '@pikku/core/services'
import {
  createScriptContent,
  getText,
  hasKey,
  putText,
} from './script-content.js'

let queue: Promise<unknown> = Promise.resolve()

// The log is a content store under
// `<dir of PIKKU_HOOK_LOG>/private/hooks/<basename>`.
export const log = (line: string): Promise<void> => {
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
