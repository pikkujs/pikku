import { throwawayRepo } from './test-support.js'

/** An invented clone plan: a data change and two frontend changes that list their pages. */
export const clonePlan = () => [
  {
    ref: 'data',
    title: 'Content tables',
    body: 'Declare sitePage and siteBlock, and getPublicSitePage with mock: true. Done when the seed loads every page.',
    specialist: 'build',
    dependsOn: [],
  },
  {
    ref: 'layout',
    title: 'Layout and the first pages',
    body: 'Build the header, footer and theme. Done when each listed page matches the original.',
    specialist: 'frontend',
    dependsOn: ['data'],
    pages: ['/', '/about', '/menu'],
  },
  {
    ref: 'rest',
    title: 'The other pages',
    body: 'Build the remaining pages. Done when each listed page matches the original.',
    specialist: 'frontend',
    dependsOn: ['layout'],
    pages: ['/workshops', '/contact'],
  },
]

/** A throwaway repo that holds a capture of an invented website (so it is a clone project) and `plan` as artifacts/plan.json. */
export const cloneProject = (plan: unknown = clonePlan()) =>
  throwawayRepo({
    'artifacts/references/www.example-bakery.test/reference.json':
      JSON.stringify({
        version: 1,
        id: 'www.example-bakery.test',
        kind: 'website',
        input: { url: 'https://www.example-bakery.test/' },
        source: { at: '2026-01-01T00:00:00.000Z' },
        parts: [],
      }),
    'artifacts/plan.json': JSON.stringify(plan, null, 1),
  })
