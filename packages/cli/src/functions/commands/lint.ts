import { pikkuSessionlessFunc } from '#pikku/function'
import { setValidateExitCode } from '../validate/validate-exit-code.js'
import {
  ValidateOutput,
  findProjectRoot,
  renderValidate,
} from '../validate/validate.js'
import { runLint } from '../validate/validate-registry.js'

export const lint = pikkuSessionlessFunc({
  description:
    'Lint every app project here: that bun lint is set up with the rules Pikku requires, then the run itself. Exits non-zero on any error.',
  output: ValidateOutput,
  func: async () => {
    const report = await runLint(await findProjectRoot(process.cwd()))
    setValidateExitCode(report)
    return report
  },
})

export { renderValidate as renderLint }
