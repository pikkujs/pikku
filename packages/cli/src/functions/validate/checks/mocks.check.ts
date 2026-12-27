import { pikkuCheck } from '@pikku/core/check'
import { reactQueryClientFile } from '../../../utils/backend-sdk.js'
import { scanFrontend } from '../../../inspector-helpers.js'
import {
  hasBuiltOutput,
  PROBLEM_REASON,
  runMocksCheck,
} from '../../mocks/run-check.js'
import { frontendFiles } from '../../mocks/stub-scan.js'

/** The loader fixes the output directory at `.pikku/` beside pikku.config.json. */
const OUT_DIR = '.pikku'

const clientOf = (
  root: string,
  config: { backends?: Record<string, unknown> }
): string | undefined => {
  try {
    return reactQueryClientFile(root, config.backends)
  } catch {
    return undefined
  }
}

export const mocks = pikkuCheck({
  title: 'Mocks and stub hooks match the project',
  applies: ({ files, config }) =>
    files.exists('.mocks') ||
    scanFrontend(
      files.root,
      frontendFiles(files.root),
      clientOf(files.root, config)
    ).stubCalls.length > 0,
  func: async ({ files, config }, _data, { report }) => {
    if (!hasBuiltOutput(files.root, OUT_DIR)) {
      report.warn('mocks-not-built', {
        message:
          'Mocks and stub hooks were not checked: the project has not been built',
        path: OUT_DIR,
        fix: 'Run `pikku all`, then validate again.',
      })
      return
    }
    const check = await runMocksCheck({
      rootDir: files.root,
      outDir: OUT_DIR,
      client: clientOf(files.root, config),
    })
    for (const call of check.calls) {
      if (!call.problem) continue
      report.error(`mocks-${call.problem}`, {
        message: `${call.file}:${call.line}  ${call.hook}(${call.rpc ? `'${call.rpc}'` : '…'}): ${PROBLEM_REASON[call.problem](call.flag)}`,
        path: call.file,
        fix:
          call.problem === 'backend-supports'
            ? `Use ${call.hook.replace(/Stub$/, '')}; the function already returns what the mock does.`
            : call.problem === 'no-flag' || call.problem === 'flag-not-literal'
              ? `Pass { featureFlag: '<flag>' } with a flag declared in the project, or implement the function and use ${call.hook.replace(/Stub$/, '')}.`
              : call.problem === 'undeclared-flag'
                ? 'Declare the flag in the project, or use one that is declared.'
                : 'Run `pikku mocks diff` to see what is wrong with the mock.',
      })
    }
    for (const call of check.missing) {
      report.error('mocks-no-function', {
        message: `${call.file}:${call.line}  ${call.hook}('${call.rpc}'): no function with that name`,
        path: call.file,
        fix: 'Implement the function, or use usePikkuQueryStub / usePikkuMutationStub with a featureFlag and a mock in .mocks/.',
      })
    }
    for (const rpc of check.dead) {
      report.warn('mocks-dead', {
        message: `${rpc}: its mock has no function and nothing calls it`,
        path: `.mocks/${rpc.replaceAll(':', '.')}`,
        fix: `Delete .mocks/${rpc.replaceAll(':', '.')}.`,
      })
    }
    for (const rpc of check.unused) {
      report.warn('mocks-unused', {
        message: `${rpc}: its mock is not called by anything in the frontend`,
        path: `.mocks/${rpc.replaceAll(':', '.')}`,
        fix: `Delete .mocks/${rpc.replaceAll(':', '.')} if it is no longer needed.`,
      })
    }
    for (const flag of check.orphanFlags) {
      report.info('mocks-orphan-flag', {
        message: `The flag "${flag}" is declared but no stub hook uses it`,
        path: 'pikku.config.json',
        fix: 'Other code may still use it. Remove it if nothing does.',
      })
    }
  },
})
