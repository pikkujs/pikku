import { pikkuSessionlessFunc } from '#pikku/function'
import {
  EnableOxlintInput,
  EnableOxlintOutput,
  renderEnableOxlint,
  runEnableOxlint,
} from '../validate/oxlint-enable.js'

export const enableOxlint = pikkuSessionlessFunc({
  description:
    'Set linting up for this app: a config with the type-aware promise rules at error, and a lint script. On Node also the oxlint devDependencies; on Bun `bun lint` needs none. Never touches source.',
  input: EnableOxlintInput,
  output: EnableOxlintOutput,
  func: async ({ config }, { dryRun, strict }) =>
    runEnableOxlint(config.configDir, { dryRun, strict }),
})

export { renderEnableOxlint }
