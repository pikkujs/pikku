import { join } from 'node:path'
import { chromium } from '../../node_modules/.bun/playwright-core@1.58.2/node_modules/playwright-core/index.mjs'
import { buildBrowser } from './build.js'
import { prioritise, classify } from './app/systems.js'
import { schedule, tick } from './runtime/run.js'

const COUNT = 10_000
const make = () =>
  new Map(
    Array.from({ length: COUNT }, (_, i) => [
      `e${i}`,
      { content: i % 3 ? `statement ${i}.` : `question ${i}?` } as Record<
        string,
        unknown
      >,
    ])
  )

// The local run, with every produced value validated.
const local = make()
tick(schedule([prioritise, classify] as any), local, true)

const built = await buildBrowser(
  [join(import.meta.dir, 'app/systems.ts')],
  join(import.meta.dir, '.out')
)
if (!built.success) throw new Error(built.logs.map((l) => l.message).join('\n'))
const bundle = await Bun.file(built.outputs[0]!.path).text()

const server = Bun.serve({
  port: 0,
  fetch: (req) =>
    new URL(req.url).pathname === '/app.js'
      ? new Response(bundle, { headers: { 'content-type': 'text/javascript' } })
      : new Response('<!doctype html><title>spike</title>', {
          headers: { 'content-type': 'text/html' },
        }),
})
const browser = await chromium.launch({
  executablePath:
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
})
const page = await browser.newPage()
const errors: string[] = []
page.on('pageerror', (e: Error) => errors.push(e.message))
await page.goto(server.url.href)

await page.evaluate(async (count: number) => {
  const app = await import('/app.js' as string)
  const world = new Map(
    Array.from({ length: count }, (_, i) => [
      `e${i}`,
      { content: i % 3 ? `statement ${i}.` : `question ${i}?` },
    ])
  )
  app.tick(world)
  await app.save('spike', world)
}, COUNT)
await page.reload()
const stored: [string, Record<string, unknown>][] = await page.evaluate(
  async () => {
    const app = await import('/app.js' as string)
    return [...(await app.load('spike'))]
  }
)
const same =
  stored.length === local.size &&
  stored.every(([id, e]) => Bun.deepEquals(e, local.get(id)))

const timings = await page.evaluate(async (count: number) => {
  const app = await import('/app.js' as string)
  const make = () =>
    new Map(
      Array.from({ length: count }, (_, i) => [
        `e${i}`,
        { content: i % 3 ? `statement ${i}.` : `question ${i}?` } as any,
      ])
    )
  const hand = (world: Map<string, any>) => {
    for (const e of world.values()) {
      const q = e.content.endsWith('?')
      e.classification = q ? 'question' : 'statement'
      e.confidence = q ? 0.9 : 0.6
      e.priority = q ? Math.round(e.confidence * 10) : 0
    }
  }
  const median = (f: (w: Map<string, any>) => void) => {
    const world = make()
    for (let i = 0; i < 50; i++) f(world)
    const times: number[] = []
    for (let i = 0; i < 101; i++) {
      const start = performance.now()
      for (let j = 0; j < 10; j++) f(world)
      times.push((performance.now() - start) / 10)
    }
    return times.sort((a, b) => a - b)[50]!
  }
  return { runtime: median(app.tick), hand: median(hand) }
}, COUNT)

console.log({
  entities: stored.length,
  sameAsValidatedLocal: same,
  errors,
  msPerTick: timings,
  bytes: bundle.length,
})
await browser.close()
await server.stop()
