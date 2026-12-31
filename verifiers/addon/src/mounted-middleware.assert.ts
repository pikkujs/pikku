import '../.pikku/pikku-bootstrap.gen.js'
import { fetch, httpRouter } from '@pikku/core/http'
import { pikkuState } from '@pikku/core/state'
import { createConfig, createSingletonServices } from './services.js'

console.log("\nThe app's middleware on a route mounted from an addon")
console.log('=========================')

pikkuState(
  null,
  'package',
  'singletonServices',
  (await createSingletonServices(await createConfig())) as any
)
httpRouter.initialize()

const hello = async (headers: Record<string, string> = {}) =>
  (
    await fetch(
      new Request('http://localhost/api/ext/hello?name=Ada', { headers })
    )
  ).status

const open = await hello({ 'x-user': 'ada' })
const blocked = await hello({ 'x-user': 'ada', 'x-blocked': '1' })
if (open !== 200 || blocked !== 403) {
  console.log(
    `✗ the app's gate did not decide the route — open: ${open}, blocked: ${blocked}`
  )
  process.exit(1)
}
console.log(`✓ the app's gate ran — open: ${open}, blocked: ${blocked}`)
