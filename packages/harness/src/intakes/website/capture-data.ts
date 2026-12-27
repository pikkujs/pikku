import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  openSync,
  readSync,
  closeSync,
} from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { pikkuHarnessGate } from '../../harness.js'
import type { HarnessFinding } from '../../harness.types.js'
import { REFERENCES_DIR } from '../../engine/references.js'

/**
 * The checks code can make on a website capture before anyone plans from it:
 * every listed page has its files, the seed rows the build imports are
 * complete and refer to each other, the pictures are real image files, and the
 * text carried into blocks is not a sliver of what the page says.
 *
 * This does NOT verify faithfulness. A page can pass every rule here and still
 * differ from the original; it says the capture is whole and usable, not that
 * its content is right. `thin-blocks` is a plausibility signal (medium), not a proof.
 */

const MAGIC: Array<(head: Buffer) => boolean> = [
  (head) => head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  (head) => head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  (head) => head.subarray(0, 4).toString('latin1') === 'GIF8',
  (head) => head.subarray(0, 4).toString('latin1') === 'RIFF',
  (head) => head.subarray(0, 2).toString('latin1') === 'BM',
  (head) => head.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0])),
  (head) => head.subarray(4, 8).toString('latin1') === 'ftyp',
  (head) =>
    /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:svg\b|\?xml|!doctype svg)/i.test(
      head.toString('utf8')
    ),
]

const DEFAULT_MIN_TEXT_RATIO = 0.2
/** The captured page's text includes its menu, header and footer, which the blocks leave out: a short page proves nothing. */
const MIN_RENDERED_TEXT = 1000

type Row = Record<string, unknown>

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

const readRows = (file: string): Row[] | undefined => {
  const rows = readJson(file)
  return Array.isArray(rows)
    ? (rows as unknown[]).filter(
        (row): row is Row =>
          typeof row === 'object' && row !== null && !Array.isArray(row)
      )
    : undefined
}

/** A page's id as the capture names its files: its path with `/` as `__`, `index` for the root. */
const idOf = (url: string): string | undefined => {
  try {
    const path = new URL(url).pathname.replace(/^\/+|\/+$/g, '')
    return path ? path.replace(/\//g, '__') : 'index'
  } catch {
    return undefined
  }
}

const lines = (file: string): string[] | undefined => {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  } catch {
    return undefined
  }
}

/** Pages a template stands for: listed in pages.txt, captured through a few sampled ones. */
const unsampled = (dir: string, urls: string[]): Set<string> => {
  const templates = readJson(join(dir, 'templates.json'))
  if (!Array.isArray(templates)) return new Set()
  const sampled = new Set(
    templates.flatMap((t) => (Array.isArray(t?.sampled) ? t.sampled : []))
  )
  const patterns = templates.map((t) => String(t?.pattern ?? ''))
  return new Set(
    urls
      .filter((url) => {
        const first = new URL(url).pathname.split('/').filter(Boolean)
        return (
          first.length >= 2 &&
          patterns.includes(`/${first[0]}/*`) &&
          !sampled.has(url)
        )
      })
      .map(idOf)
      .filter((id): id is string => id !== undefined)
  )
}

const widthsOf = (capture: unknown): number[] => {
  const widths = new Set<number>()
  if (Array.isArray(capture))
    for (const page of capture)
      for (const width of Object.keys(page?.viewports ?? {}))
        if (Number(width)) widths.add(Number(width))
  return [...widths].sort((a, b) => a - b)
}

/** The characters a page's seed blocks carry as text: headings, paragraphs, buttons and list items. */
const blockText = (blocks: Row[]): number =>
  blocks.reduce((sum, block) => {
    let items: unknown = block.items
    if (typeof items === 'string')
      try {
        items = JSON.parse(items)
      } catch {}
    const listed = Array.isArray(items) ? items.join(' ') : ''
    return sum + String(block.text ?? '').length + listed.length
  }, 0)

const slugOf = (ref: unknown): string | undefined =>
  ref && typeof ref === 'object' && typeof (ref as Row).slug === 'string'
    ? ((ref as Row).slug as string)
    : undefined

const hasImageBytes = (file: string): boolean => {
  const head = Buffer.alloc(512)
  const fd = openSync(file, 'r')
  try {
    const read = readSync(fd, head, 0, head.length, 0)
    return MAGIC.some((is) => is(head.subarray(0, read)))
  } finally {
    closeSync(fd)
  }
}

/**
 * What is wrong with one website capture (`artifacts/references/<site>`), found
 * by reading its files. `widths` default to the viewports in `capture.json`.
 */
export function captureDataProblems(
  dir: string,
  o: { widths?: number[]; minTextRatio?: number } = {}
): HarnessFinding[] {
  const found: HarnessFinding[] = []
  const add = (
    rule: string,
    message: string,
    severity: HarnessFinding['severity'] = 'high',
    file?: string
  ) => found.push({ rule, message, severity, file })

  const urls = lines(join(dir, 'pages.txt'))
  if (!urls) {
    add(
      'missing-page',
      'pages.txt is missing: the capture lists no pages.',
      'high',
      'pages.txt'
    )
    return found
  }
  const ids = urls.map(idOf).filter((id): id is string => id !== undefined)
  if (ids.length < urls.length)
    add(
      'pages-list',
      `pages.txt has ${urls.length - ids.length} line(s) that are not addresses.`,
      'medium',
      'pages.txt'
    )

  const capture = readJson(join(dir, 'capture.json'))
  if (!Array.isArray(capture))
    add(
      'no-capture-json',
      'capture.json is missing or is not a list of pages.',
      'high',
      'capture.json'
    )
  const widths = o.widths ?? widthsOf(capture)
  const skipped = unsampled(dir, urls)

  for (const id of ids) {
    if (skipped.has(id)) continue
    const missing = [
      `${id}.json`,
      join('content', 'pages', `${id}.json`),
    ].filter((name) => !existsSync(join(dir, name)))
    for (const width of widths)
      if (
        !existsSync(join(dir, `${id}-${width}.jpg`)) &&
        !existsSync(join(dir, `${id}-${width}.png`))
      )
        missing.push(`${id}-${width}.jpg`)
    if (missing.length)
      add(
        'missing-page',
        `Page "${id}" is listed in pages.txt but ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing.`,
        'high',
        missing[0]
      )
  }

  const pages = readRows(join(dir, 'seed', 'site_page.json'))
  const blocks = readRows(join(dir, 'seed', 'site_block.json'))
  if (!pages)
    add(
      'seed-page',
      'seed/site_page.json is missing or is not a list of rows.',
      'high',
      join('seed', 'site_page.json')
    )
  if (!blocks)
    add(
      'seed-blocks',
      'seed/site_block.json is missing or is not a list of rows.',
      'high',
      join('seed', 'site_block.json')
    )

  const duplicates = (rows: Row[], table: string) => {
    const seen = new Set<string>()
    for (const row of rows) {
      const slug = String(row.slug ?? '')
      if (seen.has(slug))
        add(
          'duplicate-slug',
          `${table} has two rows with the slug "${slug}".`,
          'high',
          join('seed', `${table}.json`)
        )
      seen.add(slug)
    }
    return seen
  }
  const pageSlugs = pages ? duplicates(pages, 'site_page') : new Set<string>()
  const blockSlugs = blocks
    ? duplicates(blocks, 'site_block')
    : new Set<string>()

  const documents = new Set<string>()
  if (pages) {
    for (const id of ids)
      if (!pageSlugs.has(id) && !skipped.has(id))
        add(
          'seed-page',
          `Page "${id}" has no site_page row in the seed.`,
          'high',
          join('seed', 'site_page.json')
        )
    for (const page of pages) {
      if (page.kind !== 'document') continue
      const slug = String(page.slug)
      documents.add(slug)
      if (typeof page.markdown !== 'string' || !page.markdown.trim())
        add(
          'document',
          `Document page "${slug}" has no markdown.`,
          'high',
          join('seed', 'site_page.json')
        )
      const behaviour = readJson(join(dir, `${slug}.behaviour.json`)) as
        Row | undefined
      for (const key of ['forms', 'media'])
        if (
          Array.isArray(behaviour?.[key]) &&
          (behaviour![key] as unknown[]).length
        )
          add(
            'document',
            `Document page "${slug}" has ${(behaviour![key] as unknown[]).length} ${key === 'forms' ? 'form(s)' : 'picture(s)'} in its behaviour: it is not a plain document.`,
            'high',
            `${slug}.behaviour.json`
          )
    }
  }

  if (blocks) {
    const byPage = new Map<string, Row[]>()
    for (const block of blocks) {
      const page = slugOf(block.page_id)
      if (page) byPage.set(page, [...(byPage.get(page) ?? []), block])
      for (const [column, value] of Object.entries(block)) {
        const table =
          value && typeof value === 'object' ? (value as Row).ref : undefined
        const slug = slugOf(value)
        if (typeof table !== 'string' || slug === undefined) continue
        const known =
          table === 'site_page'
            ? pageSlugs
            : table === 'site_block'
              ? blockSlugs
              : undefined
        if (known && !known.has(slug))
          add(
            'dangling-ref',
            `Block "${String(block.slug)}" ${column} points at ${table} "${slug}", which is not in the seed.`,
            'high',
            join('seed', 'site_block.json')
          )
      }
      checkPicture(dir, block, add)
    }

    for (const id of ids) {
      if (documents.has(id) || skipped.has(id) || (pages && !pageSlugs.has(id)))
        continue
      const rows = byPage.get(id) ?? []
      if (!rows.length) {
        add(
          'seed-blocks',
          `Page "${id}" has no site_block rows in the seed.`,
          'high',
          join('seed', 'site_block.json')
        )
        continue
      }
      const said = (readJson(join(dir, `${id}.json`)) as Row | undefined)?.text
      const length = typeof said === 'string' ? said.length : 0
      const ratio = length >= MIN_RENDERED_TEXT ? blockText(rows) / length : 1
      if (ratio < (o.minTextRatio ?? DEFAULT_MIN_TEXT_RATIO))
        add(
          'thin-blocks',
          `Page "${id}" keeps ${blockText(rows)} characters of text in its blocks against ${length} on the captured page (${ratio.toFixed(2)}): text may have been lost. This does not say which is right.`,
          'medium',
          join('seed', 'site_block.json')
        )
    }
  }

  const sitemap = lines(join(dir, 'sitemap.txt'))
  if (!sitemap)
    add(
      'sitemap-count',
      'There is no sitemap.txt, so the page list cannot be compared with the sitemap.',
      'low',
      'sitemap.txt'
    )
  else if (sitemap.length > urls.length)
    add(
      'sitemap-count',
      `sitemap.txt lists ${sitemap.length} pages and pages.txt ${urls.length}: the capture may have lost pages (a sitemap also lists dead addresses).`,
      'medium',
      'sitemap.txt'
    )

  return found
}

function checkPicture(
  dir: string,
  block: Row,
  add: (
    rule: string,
    message: string,
    severity?: HarnessFinding['severity'],
    file?: string
  ) => void
): void {
  const key = block.image_key
  const name = key && typeof key === 'object' ? (key as Row).file : undefined
  if (typeof name !== 'string') return
  const seed = resolve(dir, 'seed')
  const path = resolve(seed, name)
  const where = `Picture "${name}" of block "${String(block.slug)}"`
  if (!path.startsWith(seed + sep))
    add(
      'picture',
      `${where} is outside seed/.`,
      'high',
      join('seed', 'site_block.json')
    )
  else if (!existsSync(path))
    add('picture', `${where} is missing.`, 'high', relative(dir, path))
  else if (statSync(path).size === 0)
    add('picture', `${where} is empty.`, 'high', relative(dir, path))
  else if (!hasImageBytes(path))
    add(
      'picture',
      `${where} is not an image file.`,
      'high',
      relative(dir, path)
    )
}

/**
 * Runs `captureDataProblems` over each website reference of the project. It
 * reads the capture and never changes it.
 */
export const captureDataGate = pikkuHarnessGate({
  name: 'capture-data',
  description: 'The captured website is whole and its seed data is usable.',
  failOn: 'high',
  writes: [],
  func: async (_services, _data, { gate }) => {
    const root = join(gate.worktree, REFERENCES_DIR)
    if (!existsSync(root)) return []
    return readdirSync(root).flatMap((name) => {
      const dir = join(root, name)
      if (!statSync(dir).isDirectory()) return []
      const manifest = readJson(join(dir, 'reference.json')) as Row | undefined
      if (manifest?.kind !== 'website') return []
      return captureDataProblems(dir).map((finding) => ({
        ...finding,
        file: join(REFERENCES_DIR, name, finding.file ?? ''),
      }))
    })
  },
})
