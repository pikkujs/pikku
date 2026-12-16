import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const { chromium } = createRequire(resolve('package.json'))('@playwright/test')
let input = ''
for await (const chunk of process.stdin) input += chunk
const { script, url, headers } = JSON.parse(input)
const driver = await chromium.launch({
  executablePath: process.env.PROBE_CHROMIUM || undefined,
})
try {
  const page = await driver.newPage()
  const origin = new URL(url).origin
  page.on('pageerror', (e) => console.error(e.message.slice(0, 170)))
  await page.route('**/*', (route) => {
    const target = new URL(route.request().url())
    if (target.origin !== origin) return route.abort()
    if (target.pathname === '/probe-browser')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><div id="root"></div>',
      })
    return route.continue({
      headers: { ...route.request().headers(), ...headers },
    })
  })
  await page.goto(origin + '/probe-browser')
  await page.addScriptTag({ content: script, type: 'module' })
  await page.waitForFunction(() => window.probe?.ready, null, { timeout: 8000 })
  const marker = crypto.randomUUID()
  const beacon = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/analytics',
    { timeout: 20000 }
  )
  const data = await page.evaluate((marker) => window.probe.run(marker), marker)
  assert.equal((await beacon).status(), 200, 'Browser analytics')
  assert.equal(data.marker, marker)
  assert.equal(data.result, 'Probe reply.')
  assert.deepEqual(data.roles, ['partner', 'designer', 'bookkeeper'])
  assert.equal(data.label, 'de · Bereit')
  assert.equal(data.translated, 'Bereit')
  assert.equal(data.defaultLabel, 'Ready')
  assert.equal(typeof data.flag, 'boolean')
  assert.equal(await page.evaluate(() => window.probe.invoice), data.flag)
  assert.deepEqual(data.expected, { width: 8, height: 4 })
  assert.equal(data.width, 8)
  assert.equal(data.height, 4)
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('button').click()
  await (
    await picker
  ).setFiles({
    name: 'probe.png',
    mimeType: 'image/png',
    buffer: Buffer.from(data.file.split(',')[1], 'base64'),
  })
  await page.waitForFunction(() => window.probe.captured === 8, null, {
    timeout: 6000,
  })
  console.log(
    JSON.stringify({
      trace: data.trace,
      usage: await page.evaluate(() => Array.from(window.__usage)),
    })
  )
} finally {
  await driver.close()
}
