import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { gitIn } from '../../../src/engine/git.js'
import { throwawayRepo } from '../../engine/test-support.js'

/**
 * An invented website capture ("Maple & Rye Bakery") and the plans filed for it,
 * built in code so the tests carry no third-party data. Everything here is made
 * up: the host ends in `.test`, the owner is "Alex Example", the links go to
 * `*.example.test`. Nothing is random and no date is the current one.
 */

export const HOST = 'www.example-bakery.test'
export const SITE = join('artifacts', 'references', HOST)
export const SEED_DIR = `artifacts/references/${HOST}/seed`
export const WIDTHS = [390, 1440, 1920]
export const OWNER = {
  name: 'Alex Example',
  email: 'owner@example-bakery.test',
}
export const PHONE = '+00 000 0000'
export const PAY_HOST = 'pay.example.test'
export const TICKETS_HOST = 'tickets.example.test'
export const CDN_HOST = 'static.cdn.example.test'
export const SIBLING_HOST = 'orders.example-bakery.test'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])

const MENU = ['Home', 'About', 'Menu', 'Workshops', 'Journal', 'Contact']
const FOOTER = `Maple & Rye Bakery. ${OWNER.email}. ${PHONE}. Terms.`

/** The pages of the site, in the order of pages.txt. */
export const PAGE_IDS = [
  'index',
  'about',
  'menu',
  'workshops',
  'journal',
  'terms',
  'contact',
  'delivery',
] as const
export type PageId = (typeof PAGE_IDS)[number]

const pathOf = (id: string) => (id === 'index' ? '/' : `/${id}`)
const urlOf = (id: string) => `https://${HOST}${pathOf(id)}`

const SENTENCES = [
  'We bake with rye and maple syrup in a small oven behind the shop.',
  'The starter on the counter is older than the shop and is fed every morning.',
  'Loaves are shaped by hand and left to rise overnight in the cold room.',
  'Every Saturday a crate of seeded rolls goes to the market by the river.',
  'Flour comes from a mill two valleys away and arrives in paper sacks.',
  'Nothing is sold the day after it is baked: what is left goes to the food bank.',
  'Alex Example opened the bakery with one oven and a borrowed table.',
  'Children are welcome to watch the dough being folded through the glass.',
]
/** A deterministic paragraph of `n` invented sentences, starting from sentence `from`. */
const paragraph = (from: number, n: number) =>
  Array.from(
    { length: n },
    (_, i) => SENTENCES[(from + i) % SENTENCES.length]
  ).join(' ')

interface Block {
  type: 'heading' | 'markdown' | 'image' | 'list' | 'button'
  text?: string
  level?: number
  items?: string[]
  image?: string
  href?: string
}

const BLOCKS: Record<Exclude<PageId, 'terms'>, Block[]> = {
  index: [
    { type: 'heading', level: 1, text: 'Maple & Rye Bakery' },
    { type: 'markdown', text: paragraph(0, 2) },
    { type: 'image', image: 'pictures/index-1.jpg' },
    { type: 'button', text: 'See the menu', href: '/menu' },
  ],
  about: [
    { type: 'heading', level: 1, text: 'About the bakery' },
    { type: 'image', image: 'pictures/about-1.png' },
    { type: 'markdown', text: paragraph(0, 5) },
    { type: 'heading', level: 2, text: 'How we work' },
    { type: 'markdown', text: paragraph(3, 5) },
    { type: 'markdown', text: paragraph(5, 4) },
  ],
  menu: [
    { type: 'heading', level: 1, text: 'Menu' },
    { type: 'markdown', text: paragraph(1, 2) },
    {
      type: 'list',
      items: ['Rye loaf', 'Maple bun', 'Seeded roll', 'Sourdough boule'],
    },
    { type: 'markdown', text: paragraph(4, 2) },
  ],
  workshops: [
    { type: 'heading', level: 1, text: 'Bread workshops' },
    { type: 'markdown', text: paragraph(2, 3) },
    { type: 'image', image: 'pictures/workshops-1.jpg' },
    {
      type: 'button',
      text: 'Book a place',
      href: `https://${TICKETS_HOST}/workshops`,
    },
  ],
  journal: [
    { type: 'heading', level: 1, text: 'Journal' },
    { type: 'markdown', text: paragraph(6, 3) },
    { type: 'heading', level: 2, text: 'Winter loaves' },
    { type: 'markdown', text: paragraph(0, 3) },
  ],
  contact: [
    { type: 'heading', level: 1, text: 'Contact' },
    {
      type: 'markdown',
      text: `Write to ${OWNER.email} or call ${PHONE}, or leave a message here and ${OWNER.name} will answer within two days.`,
    },
  ],
  delivery: [{ type: 'markdown', text: 'We deliver on Fridays.' }],
}

const TERMS_MARKDOWN = [
  '# Terms',
  ...Array.from({ length: 12 }, (_, i) => `${i + 1}. ${paragraph(i, 3)}`),
].join('\n\n')

const textOf = (block: Block) =>
  [block.text ?? '', ...(block.items ?? [])].join(' ')

/** What the captured page says: the site's menu, the page's blocks and the footer. */
const pageText = (id: PageId) =>
  id === 'terms'
    ? `${MENU.join(' ')}\n${TERMS_MARKDOWN}\n${FOOTER}`
    : `${MENU.join(' ')}\n${BLOCKS[id].map(textOf).join('\n')}\n${FOOTER}`

const json = (value: unknown) => `${JSON.stringify(value, null, 1)}\n`

/** The text files of the capture, by path under the site folder. */
const captureFiles = (): Record<string, string> => {
  const files: Record<string, string> = {}
  files['pages.txt'] = PAGE_IDS.map(urlOf).join('\n') + '\n'
  files['reference.json'] = json({
    version: 1,
    id: HOST,
    kind: 'website',
    input: { url: `https://${HOST}/` },
    source: { at: '2026-01-01T00:00:00.000Z' },
    parts: ['page:/'],
  })
  files['capture.json'] = json(
    PAGE_IDS.map((id) => ({
      id,
      url: urlOf(id),
      viewports: Object.fromEntries(
        WIDTHS.map((w) => [
          w,
          { sections: 3, images: 1, textBlocks: 5, scrollWidth: w },
        ])
      ),
    }))
  )
  files['behaviour.json'] = json({
    site: `https://${HOST}/`,
    sitemaps: [],
    outsideHosts: {
      [CDN_HOST]: { pages: ['index'], types: { image: 4 } },
      [PAY_HOST]: { pages: ['menu'], types: { link: 1 } },
      [TICKETS_HOST]: { pages: ['workshops'], types: { link: 1 } },
    },
    forms: [
      {
        page: 'contact',
        fields: [
          { type: 'text', name: 'name' },
          { type: 'email', name: 'email' },
          { type: 'textarea', name: 'message' },
        ],
      },
    ],
    siblings: [{ host: SIBLING_HOST }],
    paymentLinks: [`https://${PAY_HOST}/b/loaf-box`],
  })

  const pages: object[] = []
  const blocks: object[] = []
  const index: object[] = []
  for (const id of PAGE_IDS) {
    const document = id === 'terms'
    files[`${id}.json`] = json({
      id,
      url: urlOf(id),
      title: `${id} | Maple & Rye Bakery`,
      description: `The ${id} page.`,
      menu: MENU,
      headings: [],
      pictures: [],
      text: pageText(id),
    })
    files[`${id}.behaviour.json`] = json({
      id,
      url: urlOf(id),
      status: 200,
      redirects: [],
      forms:
        id === 'contact'
          ? [{ fields: [{ type: 'email' }, { type: 'textarea' }] }]
          : [],
      media: [],
      submits:
        id === 'contact' ? [{ url: `https://${HOST}/_api/contact` }] : [],
      paymentLinks: id === 'menu' ? [`https://${PAY_HOST}/b/loaf-box`] : [],
    })
    pages.push({
      slug: id,
      path: pathOf(id),
      title: `${id} | Maple & Rye Bakery`,
      description: `The ${id} page.`,
      language: 'en',
      url: urlOf(id),
      kind: document ? 'document' : 'page',
      ...(document ? { markdown: TERMS_MARKDOWN } : {}),
    })
    const rows = document ? [] : BLOCKS[id as Exclude<PageId, 'terms'>]
    rows.forEach((block, position) => {
      blocks.push({
        slug: `${id}/${position}`,
        page_id: { ref: 'site_page', slug: id },
        position,
        type: block.type,
        ...(block.level ? { level: block.level } : {}),
        ...(block.text ? { text: block.text } : {}),
        ...(block.items ? { items: JSON.stringify(block.items) } : {}),
        ...(block.href ? { href: block.href } : {}),
        ...(block.image ? { image_key: { file: block.image } } : {}),
      })
    })
    index.push({
      id,
      path: pathOf(id),
      title: `${id} | Maple & Rye Bakery`,
      file: `content/pages/${id}.json`,
      blocks: rows.length,
      characters: document
        ? TERMS_MARKDOWN.length
        : rows.reduce((sum, b) => sum + textOf(b).length, 0),
      pictures: rows.filter((b) => b.image).length,
    })
    files[join('content', 'pages', `${id}.json`)] = json({
      id,
      path: pathOf(id),
      blocks: rows,
    })
  }
  files[join('content', 'index.json')] = json(index)
  files[join('seed', 'site_page.json')] = json(pages)
  files[join('seed', 'site_block.json')] = json(blocks)
  return files
}

/** The notes of the site archaeology, by file name under `knowledge/site/`. */
const NOTES: Record<string, string> = {
  'index.md': `# Maple & Rye Bakery\n\nEight pages, one contact form, a ticket link and a payment link.\n`,
  'forms.md': `# Forms\n\nThe contact page asks for a name, an email address and a message.\n`,
  'outside-services.md': `# Outside services\n\nTickets: https://${TICKETS_HOST}/workshops. Payments: https://${PAY_HOST}/b/loaf-box.\n`,
  'interactions.md': `# Interactions\n\nThe menu opens on tap on a phone.\n`,
}

/** The ways a plan can break exactly one rule; the good plan breaks none. */
export type PlanFlaw =
  | 'note-only'
  | 'content-submits'
  | 'borrowed-fields'
  | 'no-seed'
  | 'page-per-change'

export interface ExampleChange {
  ref: string
  title: string
  body: string
  specialist: string
  dependsOn: string[]
  pages?: string[]
}

const SEED_LINE = `Done when pikku db seed --from ${SEED_DIR} --tables site_page,site_block loads every page and a second run changes nothing.`
const DATA_BODY = `Declare sitePage and siteBlock, and getPublicSitePage with mock: true. ${SEED_LINE}\n\nEvidence:\n- Pages: page:index, page:about, behaviour:forms[0]`
const FORMS_BODY = `Declare contactMessage with one column per answer (name, email, message), and submitContactMessage({name, email, message}) with mock: true. Done when a visitor can send the message and the owner can read it.\n\nEvidence:\n- Contact form: page:contact, behaviour:forms[0].fields`
const LINKS_BODY = `Keep ${PAY_HOST} and ${TICKETS_HOST} as outside links, replace ${CDN_HOST} with the site's own pictures, and keep ${SIBLING_HOST} as a link. Done when each link opens the same place as on the original.\n\nEvidence:\n- Tickets: page:workshops, behaviour:outsideHosts.${TICKETS_HOST}\n- Payments: page:menu, behaviour:outsideHosts.${PAY_HOST}, note:outside-services.md\n- Pictures: page:index, behaviour:outsideHosts.${CDN_HOST}`
const pagesBody = (what: string) =>
  `${what} Done when each listed page matches the original at 390, 1440 and 1920 pixels.\n\nEvidence:\n- Layout: page:index, page:about`

/** A change that only lists pages, for the plan that has one change per group of pages. */
const pageChange = (i: number): ExampleChange => ({
  ref: `group-${i}`,
  title: `Page group ${i}`,
  body: pagesBody('Build this group of pages.'),
  specialist: 'frontend',
  dependsOn: ['data'],
  pages: [`/group-${i}`],
})

/** The plan filed for the bakery. With a `flaw`, it breaks that one rule and no other. */
export const examplePlan = (flaw?: PlanFlaw): ExampleChange[] => {
  const plan: ExampleChange[] = [
    {
      ref: 'data',
      title: 'Content tables and seed',
      body: DATA_BODY,
      specialist: 'build',
      dependsOn: [],
    },
    {
      ref: 'forms',
      title: 'Contact messages',
      body: FORMS_BODY,
      specialist: 'build',
      dependsOn: ['data'],
    },
    {
      ref: 'layout',
      title: 'Layout and the first pages',
      body: pagesBody('Build the header, footer and theme.'),
      specialist: 'frontend',
      dependsOn: ['data'],
      pages: ['/', '/about', '/menu'],
    },
    {
      ref: 'pages',
      title: 'The other pages',
      body: pagesBody(
        'Build the block-rendering route and the terms document.'
      ),
      specialist: 'frontend',
      dependsOn: ['layout', 'forms'],
      pages: ['/workshops', '/journal', '/terms', '/contact', '/delivery'],
    },
    {
      ref: 'links',
      title: 'Outside links',
      body: LINKS_BODY,
      specialist: 'build',
      dependsOn: ['data'],
    },
  ]
  const at = (ref: string) => plan.find((c) => c.ref === ref)!
  switch (flaw) {
    case 'note-only':
      at('forms').body += '\n- Opening hours: note:interactions.md'
      break
    case 'content-submits':
      at('data').body = at('data').body.replace(
        ' Done when',
        ' Declare submitNewsletterSignup({email}) with mock: true. Done when'
      )
      break
    case 'borrowed-fields':
      at('forms').body = at('forms').body.replace(
        'one column per answer (name, email, message)',
        'one column per answer in the signatures declared in the first change'
      )
      break
    case 'no-seed':
      at('data').body = at('data').body.replace(
        SEED_LINE,
        'Done when you can read a page.'
      )
      break
    case 'page-per-change':
      for (let i = 1; i <= 5; i++) plan.push(pageChange(i))
      break
  }
  return plan
}

/**
 * A throwaway git repo holding the invented capture, its site notes and a plan
 * as `artifacts/plan.json` (the good plan, or one with `flaw`). Each screenshot
 * and seed picture is a 4-byte file with an image's magic bytes. `drop` names
 * files of the capture (relative to it) to leave out.
 */
export const exampleProject = async (
  flaw?: PlanFlaw,
  opts: { drop?: string[] } = {}
): Promise<string> => {
  const top = await throwawayRepo()
  const files = new Map<string, string | Buffer>()
  for (const [name, text] of Object.entries(captureFiles()))
    files.set(join(SITE, name), text)
  for (const [name, text] of Object.entries(NOTES))
    files.set(join('knowledge', 'site', name), text)
  files.set(join('artifacts', 'plan.json'), json(examplePlan(flaw)))
  for (const id of PAGE_IDS)
    for (const width of WIDTHS)
      files.set(join(SITE, `${id}-${width}.jpg`), JPEG)
  for (const blocks of Object.values(BLOCKS))
    for (const block of blocks)
      if (block.image)
        files.set(
          join(SITE, 'seed', block.image),
          block.image.endsWith('.png') ? PNG : JPEG
        )
  for (const name of opts.drop ?? []) files.delete(join(SITE, name))
  for (const [path, content] of files) {
    await mkdir(dirname(join(top, path)), { recursive: true })
    await writeFile(join(top, path), content)
  }
  const run = gitIn(top)
  await run(['add', '-A'])
  await run(['commit', '-q', '-m', 'example site'])
  return top
}
