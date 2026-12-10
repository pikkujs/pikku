import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitIn, throwawayRepo } from './test-support.js'

const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  '../fixtures/wildwoman'
)
export const SITE = join('artifacts', 'references', 'www.wildwomanreborn.com')

export const WILDWOMAN_PLANS = [
  '345f8ed7',
  'b83b2adb',
  'ba85f88b',
  '2f3788bd',
] as const

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])

/**
 * A throwaway git repo holding the wildwomanreborn.com capture (JSON only), its
 * site notes and one of the four plans as `artifacts/plan.json`. The pictures
 * are not in the fixture: each page screenshot and seed picture is a 4-byte
 * file with an image's magic bytes. `drop` names files of the capture (relative
 * to it) to leave out.
 */
export const wildwomanProject = async (
  plan: (typeof WILDWOMAN_PLANS)[number],
  opts: { drop?: string[] } = {}
): Promise<string> => {
  const top = await throwawayRepo()
  await cp(join(FIXTURE, 'artifacts'), join(top, 'artifacts'), {
    recursive: true,
  })
  await cp(join(FIXTURE, 'knowledge'), join(top, 'knowledge'), {
    recursive: true,
  })
  await cp(
    join(FIXTURE, 'plans', `${plan}.json`),
    join(top, 'artifacts/plan.json')
  )

  const site = join(top, SITE)
  const stubs = new Map<string, Buffer>()
  const capture = JSON.parse(await readFile(join(site, 'capture.json'), 'utf8'))
  for (const page of capture) {
    for (const width of Object.keys(page.viewports))
      stubs.set(`${page.id}-${width}.jpg`, JPEG)
  }
  const blocks = JSON.parse(
    await readFile(join(site, 'seed/site_block.json'), 'utf8')
  )
  for (const block of blocks) {
    const file: string | undefined = block.image_key?.file
    if (file) stubs.set(join('seed', file), file.endsWith('.png') ? PNG : JPEG)
  }
  for (const name of opts.drop ?? []) stubs.delete(name)
  for (const [name, bytes] of stubs) {
    await mkdir(dirname(join(site, name)), { recursive: true })
    await writeFile(join(site, name), bytes)
  }
  for (const name of opts.drop ?? [])
    await rm(join(site, name), { force: true })

  const run = gitIn(top)
  await run(['add', '-A'])
  await run(['commit', '-q', '-m', 'wildwoman'])
  return top
}
