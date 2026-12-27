import { pathToFileURL } from 'node:url'
import type { CheckReport, CheckSeverity, PikkuCheck } from '@pikku/core/check'
import type { CheckRequest, CheckResponse } from './isolated-check.js'
import { CheckProjects } from './check-projects.js'

const send = (message: CheckResponse) => process.send!(message)

const execute = async ({ path, name, request }: CheckRequest) => {
  try {
    const module = await import(pathToFileURL(path).href)
    const check: PikkuCheck = module[name]
    if (typeof check?.func !== 'function')
      throw new Error(`${path} no longer exports it`)
    if (request.action === 'load') {
      send({
        kind: 'done',
        title: check.title,
        scope: check.scope,
        applies: !!check.applies,
      })
      return
    }
    const services = await new CheckProjects().services(
      request.dir,
      check.scope
    )
    if (request.action === 'applies') {
      send({
        kind: 'done',
        applies: await check.applies!(services, request.data),
      })
      return
    }
    const add =
      (severity: CheckSeverity): CheckReport['error'] =>
      (id, problem) => {
        send({ kind: 'finding', finding: { id, severity, ...problem } })
      }
    await check.func(services, request.data, {
      report: { error: add('error'), warn: add('warn'), info: add('info') },
    })
    send({ kind: 'done' })
  } catch (error) {
    send({
      kind: 'failed',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

process.once('message', (request: CheckRequest) => {
  void execute(request)
})
