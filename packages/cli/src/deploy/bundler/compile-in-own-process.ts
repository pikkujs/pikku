import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isCompiled } from '../../utils/cli-invocation.js'
import type { CompileInput, CompileResult } from './bundler.interface.js'

export type CompileResponse = { result: CompileResult } | { failed: string }

export const compileInOwnProcess = (
  input: CompileInput
): Promise<CompileResult> =>
  new Promise((resolve, reject) => {
    const args = isCompiled(import.meta.url)
      ? ['--pikku-compile-child']
      : [
          fileURLToPath(
            new URL(
              import.meta.url.endsWith('.ts')
                ? './compile-child.ts'
                : './compile-child.js',
              import.meta.url
            )
          ),
        ]
    const child = spawn(process.execPath, args, {
      stdio: ['ignore', process.stderr, 'inherit', 'ipc'],
      // The input has patterns and the result a set, which JSON would lose.
      serialization: 'advanced',
    })
    child.once('error', reject)
    child.once('message', (response: CompileResponse) =>
      'result' in response
        ? resolve(response.result)
        : reject(new Error(response.failed))
    )
    child.once('exit', () =>
      reject(new Error('The bundler ended before it was done'))
    )
    child.send({ ...input, ownProcess: false } satisfies CompileInput)
  })
