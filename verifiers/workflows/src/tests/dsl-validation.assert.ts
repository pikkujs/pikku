/**
 * Verifies that the inspector rejects invalid DSL patterns.
 * Creates temp projects with invalid workflows and asserts pikku exits with code 1.
 */

import { randomUUID } from 'node:crypto'
import { join, relative } from 'path'
import { tmpdir } from 'os'
import { execFileSync } from 'child_process'
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createScriptContent, putText } from '../script-content.js'

const PIKKU_BIN = join(
  import.meta.dirname!,
  '../../../../packages/cli/dist/bin/pikku.js'
)

type Engine = 'go' | 'rs'

interface TestCase {
  name: string
  /** The inspector engines this case runs under; both unless it says otherwise. */
  engines?: Engine[]
  wrapper: 'pikkuWorkflowFunc' | 'pikkuWorkflowComplexFunc'
  /** Module-level code written between the imports and the workflow. */
  prelude?: string
  body: string
  shouldFail: boolean
  /** The diagnostic that has to be the reason it failed. */
  mentions?: string
}

const cases: TestCase[] = [
  // --- pikkuWorkflowFunc rejections ---
  {
    name: 'dsl: rejects inline functions',
    wrapper: 'pikkuWorkflowFunc',
    body: `await workflow.do('step', async () => ({ ok: true }))`,
    shouldFail: true,
  },
  {
    name: 'dsl: rejects while loops',
    wrapper: 'pikkuWorkflowFunc',
    body: `
      let i = 0
      while (i < 3) {
        await workflow.do('step', 'myRpc', { i })
        i++
      }`,
    shouldFail: true,
  },
  {
    name: 'dsl: rejects for-in loops',
    wrapper: 'pikkuWorkflowFunc',
    body: `
      for (const key in data) {
        await workflow.do('step', 'myRpc', { key })
      }`,
    shouldFail: true,
  },
  {
    name: 'dsl: rejects unawaited workflow.do',
    wrapper: 'pikkuWorkflowFunc',
    body: `workflow.do('step', 'myRpc', data)`,
    shouldFail: true,
  },

  // --- pikkuWorkflowComplexFunc rejections ---
  {
    name: 'complex: rejects while loops',
    wrapper: 'pikkuWorkflowComplexFunc',
    body: `
      let i = 0
      while (i < 3) {
        await workflow.do('step', 'myRpc', { i })
        i++
      }`,
    shouldFail: true,
  },
  {
    name: 'complex: rejects for-in loops',
    wrapper: 'pikkuWorkflowComplexFunc',
    body: `
      for (const key in data) {
        await workflow.do('step', 'myRpc', { key })
      }`,
    shouldFail: true,
  },
  {
    name: 'complex: rejects unawaited workflow.do',
    wrapper: 'pikkuWorkflowComplexFunc',
    body: `workflow.do('step', 'myRpc', data)`,
    shouldFail: true,
  },
  {
    name: 'complex: rejects do-while loops',
    wrapper: 'pikkuWorkflowComplexFunc',
    body: `
      let i = 0
      do {
        await workflow.do('step', 'myRpc', { i })
        i++
      } while (i < 3)`,
    shouldFail: true,
  },
  {
    name: 'dsl: rejects for loops',
    wrapper: 'pikkuWorkflowFunc',
    body: `
      for (let i = 0; i < 3; i++) {
        await workflow.do('step', 'myRpc', { i })
      }`,
    shouldFail: true,
  },

  // --- constructs the graph cannot show must fail, not vanish ---
  {
    name: 'dsl: rejects forEach around a workflow call',
    wrapper: 'pikkuWorkflowFunc',
    body: `
      ;(data as any).items.forEach(async (i: any) => {
        await workflow.do('step', 'myRpc', { i })
      })`,
    shouldFail: true,
    mentions: 'PKU641',
  },
  {
    name: 'dsl: rejects a virtualUser on a plain workflow step',
    wrapper: 'pikkuWorkflowFunc',
    body: `
      const virtualUsers: any = {}
      await workflow.do('step', 'myRpc', {}, { virtualUser: virtualUsers.bob })`,
    shouldFail: true,
    mentions: 'PKU641',
  },
  {
    name: 'dsl: accepts reassigning a let that holds a step result',
    wrapper: 'pikkuWorkflowFunc',
    body: `
      let count: any = await workflow.do('first', 'myRpc', {})
      count = count + 1
      await workflow.do('second', 'myRpc', { count })`,
    shouldFail: false,
  },
  {
    name: 'dsl: rejects reassigning a let that holds a filtered data array',
    wrapper: 'pikkuWorkflowFunc',
    body: `
      let kept = data.value.filter((i: any) => i.on)
      kept = data.value
      await workflow.do('second', 'myRpc', { kept })`,
    shouldFail: true,
    mentions: 'PKU641',
  },
  {
    name: 'dsl: rejects a Promise.all(map) that is not over a data array',
    wrapper: 'pikkuWorkflowFunc',
    body: `
      await Promise.all(
        [data.value].filter(Boolean).map((v) => workflow.do('step', 'myRpc', { v }))
      )`,
    shouldFail: true,
    mentions: 'PKU641',
  },

  // --- a DSL body is a closed whitelist: anything outside it is PKU641 ---
  {
    name: 'dsl: rejects a call to a helper function',
    wrapper: 'pikkuWorkflowFunc',
    body: `
      const pick = (v: string) => v.toUpperCase()
      await workflow.do('step', 'myRpc', { v: pick(data.value) })`,
    shouldFail: true,
    mentions: 'PKU641',
  },
  {
    name: 'dsl: rejects a name that is not declared',
    wrapper: 'pikkuWorkflowFunc',
    body: `
      let total = 0
      await workflow.do('step', 'myRpc', { total, limit: maxRefund })`,
    shouldFail: true,
    mentions: 'PKU641',
  },
  {
    name: 'dsl: rejects JSON.parse in the body',
    wrapper: 'pikkuWorkflowFunc',
    body: `await workflow.do('step', 'myRpc', { v: JSON.parse(data.value) })`,
    shouldFail: true,
    mentions: 'PKU641',
  },
  {
    name: 'dsl: rejects JSON.stringify with a replacer',
    wrapper: 'pikkuWorkflowFunc',
    body: `await workflow.do('step', 'myRpc', { v: JSON.stringify(data, null, 2) })`,
    shouldFail: true,
    mentions: 'PKU641',
  },

  // --- approval gates must say who answers them ---
  {
    name: 'dsl: rejects an approval with no approvers',
    wrapper: 'pikkuWorkflowFunc',
    prelude: `export const Decision: any = {}`,
    body: `await workflow.approval('sign-off', { schema: Decision })`,
    shouldFail: true,
    mentions: 'PKU645',
  },
  {
    name: 'dsl: rejects an approval schema that is not exported',
    wrapper: 'pikkuWorkflowFunc',
    prelude: `const Decision: any = {}`,
    body: `await workflow.approval('sign-off', { approvers: 'owner', schema: Decision })`,
    shouldFail: true,
    mentions: 'PKU641',
  },
  {
    name: 'complex: rejects an approval with no approvers',
    wrapper: 'pikkuWorkflowComplexFunc',
    body: `await workflow.approval('sign-off', { schema: data as any })`,
    shouldFail: true,
  },
]

type TestProject = { dir: string; remove: () => Promise<void> }

// The content service has no temp dir, so the project is a bucket of a
// content store rooted at a fresh directory; a LocalContent keeps a bucket's
// files under `<root>/private/<bucket>`, which is the project's working dir.
async function createTestProject(testCase: TestCase): Promise<TestProject> {
  const root = join(tmpdir(), `pikku-dsl-test-${randomUUID()}`)
  const content = createScriptContent(root)
  const tmpDir = join(root, 'private', 'project')
  const writeFile = (path: string, text: string) =>
    putText(content, 'project', relative(tmpDir, path), text)

  await writeFile(
    join(tmpDir, 'pikku.config.json'),
    JSON.stringify({
      tsconfig: './tsconfig.json',
      backends: { api: { filter: {} } },
    })
  )

  await writeFile(
    join(tmpDir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'Node16',
        moduleResolution: 'Node16',
        strict: true,
        esModuleInterop: true,
        outDir: './dist',
      },
      include: ['src'],
    })
  )

  await writeFile(
    join(tmpDir, 'package.json'),
    JSON.stringify({
      name: 'test-project',
      type: 'module',
      dependencies: {
        '@pikku/core': 'workspace:*',
      },
    })
  )

  const workflowCode = `
import { ${testCase.wrapper} } from '../.pikku/workflow/pikku-workflow-types.gen.js'
${testCase.prelude ?? ''}

export const testWorkflow = ${testCase.wrapper}<{ value: string }, unknown>({
  func: async (_services, data, { workflow }) => {
    ${testCase.body}
  },
})
`
  await writeFile(join(tmpDir, 'src', 'test.workflow.ts'), workflowCode)

  return {
    dir: tmpDir,
    remove: async () => {
      await content.deleteByPrefix('project', '')
    },
  }
}

function runPikku(
  dir: string,
  engine: Engine
): { exitCode: number; output: string } {
  try {
    const output = execFileSync('node', [PIKKU_BIN], {
      cwd: dir,
      env: { ...process.env, PIKKU_INSPECTOR: engine },
      stdio: 'pipe',
      timeout: 30_000,
    })
    return { exitCode: 0, output: output.toString() }
  } catch (err: any) {
    return {
      exitCode: err.status ?? 1,
      output: (err.stdout?.toString() ?? '') + (err.stderr?.toString() ?? ''),
    }
  }
}

describe('DSL validation verifier', () => {
  for (const testCase of cases) {
    for (const engine of testCase.engines ?? (['go', 'rs'] as const)) {
      test(`${testCase.name} (${engine})`, async () => {
        const project = await createTestProject(testCase)
        try {
          const { exitCode, output } = runPikku(project.dir, engine)

          if (testCase.shouldFail) {
            assert.notEqual(
              exitCode,
              0,
              `Expected pikku to fail for "${testCase.name}" but it succeeded.\nOutput: ${output}`
            )
            if (testCase.mentions) {
              assert.ok(
                output.includes(testCase.mentions),
                `Expected "${testCase.name}" to fail with ${testCase.mentions}.\nOutput: ${output}`
              )
            }
          } else {
            assert.equal(
              exitCode,
              0,
              `Expected pikku to succeed for "${testCase.name}" but it failed with exit code ${exitCode}.\nOutput: ${output}`
            )
          }
        } finally {
          await project.remove()
        }
      })
    }
  }
})
