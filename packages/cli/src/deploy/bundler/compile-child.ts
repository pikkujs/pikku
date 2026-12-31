import { BunBundler } from './bun-bundler.js'
import type { CompileInput } from './bundler.interface.js'
import type { CompileResponse } from './compile-in-own-process.js'
import { formatBundleError } from './format-bundle-error.js'

const compile = async (input: CompileInput) => {
  let response: CompileResponse
  try {
    response = { result: await new BunBundler().compile(input) }
  } catch (error) {
    response = { failed: formatBundleError(error) }
  }
  process.send?.(response, () => process.disconnect?.())
}

process.once('message', (input: CompileInput) => {
  void compile(input)
})
