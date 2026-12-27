import { pikkuSessionlessFunc } from '#pikku/function'
import {
  EnableLintInput,
  EnableLintOutput,
  renderEnableLint,
  runEnableLint,
} from '../validate/lint-enable.js'

export const enableLint = pikkuSessionlessFunc({
  description:
    'Set linting up for this app: a [lint] section in bunfig.toml with the type-aware promise rules at error, and a lint script. Never touches source.',
  input: EnableLintInput,
  output: EnableLintOutput,
  func: async ({ config }, { dryRun, strict }) =>
    runEnableLint(config.configDir, { dryRun, strict }),
})

export { renderEnableLint }
