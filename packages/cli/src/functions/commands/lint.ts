import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pikkuSessionlessFunc } from '#pikku/function'
import { setValidateExitCode } from '../validate/validate-exit-code.js'
import {
  ValidateOutput,
  findProjectRoot,
  renderValidate,
} from '../validate/validate.js'
import { runLint } from '../validate/validate-registry.js'

/**
 * The project the caller is standing in: the nearest `pikku.config.json` that is
 * not a main package's (`"main": true` defers to the project above it). With
 * none, the workspace root, so a repo of addons is linted whole from its top.
 */
export const findLintRoot = async (startDir: string): Promise<string> => {
  for (let dir = startDir; ; dir = dirname(dir)) {
    const file = join(dir, 'pikku.config.json')
    if (existsSync(file)) {
      const config = await readFile(file, 'utf8')
        .then((text) => JSON.parse(text) as { main?: unknown })
        .catch(() => null)
      if (config?.main !== true) return dir
    }
    if (dirname(dir) === dir) return findProjectRoot(startDir)
  }
}

export const lint = pikkuSessionlessFunc({
  description:
    'Lint the app project you are in: that bun lint is set up with the rules Pikku requires, then the run itself. Exits non-zero on any error.',
  output: ValidateOutput,
  func: async () => {
    const report = await runLint(await findLintRoot(process.cwd()))
    setValidateExitCode(report)
    return report
  },
})

export { renderValidate as renderLint }
