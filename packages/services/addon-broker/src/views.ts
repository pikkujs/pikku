import { z } from 'zod'
import { createHash } from 'node:crypto'
import { ForbiddenError } from '@pikku/core/errors'

const slug = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)
const label = z.string().trim().min(1).max(100)
const version = z
  .string()
  .regex(/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/)
const field = z
  .object({
    key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/),
    label,
    format: z.enum(['text', 'number', 'cents']).default('text'),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
  })
  .strict()

const view = z
  .object({
    id: slug,
    title: label,
    operation: z.string().regex(/^(?:[\w@./-]+:)?[a-zA-Z][a-zA-Z0-9_]*$/),
    scopes: z.array(z.string().trim().min(1).max(128)).min(1).max(64),
    fields: z.array(field).min(1).max(32),
  })
  .strict()

const addon = z
  .object({
    installation: slug,
    packageName: z
      .string()
      .regex(/^(?:@[a-z0-9-]+\/)?[a-z][a-z0-9._-]{0,127}$/),
    version,
    views: z.array(view).max(64),
  })
  .strict()
export type PublishedAddon = z.infer<typeof addon>

export function publishedAddons(input: unknown): PublishedAddon[] {
  const entries = z.array(addon).max(128).parse(input)
  const names = new Set<string>()
  for (const entry of entries) {
    if (
      names.has(entry.installation) ||
      new Set(entry.views.map((v) => v.id)).size !== entry.views.length
    )
      throw new Error('Duplicate installation or view')
    names.add(entry.installation)
    for (const v of entry.views)
      for (const f of v.fields)
        if (f.format === 'cents' && !f.currency)
          throw new Error('Missing currency')
  }
  return entries
}

export function previewAddonChanges(
  previous: PublishedAddon[],
  candidate: PublishedAddon[]
) {
  const byName = (all: PublishedAddon[]) =>
    new Map(all.map((a) => [a.installation, a]))
  const old = byName(previous),
    next = byName(candidate)
  const grants = (a?: PublishedAddon) =>
    [
      ...new Set(
        a?.views.flatMap((v) => v.scopes.map((s) => v.operation + ' ' + s))
      ),
    ].sort()
  return [...new Set([...old.keys(), ...next.keys()])].flatMap(
    (installation) => {
      const a = old.get(installation),
        b = next.get(installation)
      if (JSON.stringify(a) === JSON.stringify(b)) return []
      if (a && b) {
        if (a.packageName !== b.packageName)
          throw new Error(
            'Remove the installation before replacing its package'
          )
        const first = a.version.split('.').map(Number)
        const second = b.version.split('.').map(Number)
        const i = first.findIndex((v, i) => v !== second[i])
        if (i < 0)
          throw new Error('Publish a new version for a changed addon manifest')
        if (first[i] > second[i])
          throw new Error('Addon downgrade is unsupported')
      }
      const before = grants(a),
        after = grants(b)
      return [
        {
          installation,
          packageName: (b ?? a)!.packageName,
          from: a?.version,
          to: b?.version,
          gained: after.filter((g) => !before.includes(g)),
          lost: before.filter((g) => !after.includes(g)),
        },
      ]
    }
  )
}

export function addonViews(deploymentId: string, addons: PublishedAddon[]) {
  return addons.flatMap(({ installation, packageName, version, views }) =>
    views.map((v) => ({
      installation,
      packageName,
      version,
      id: v.id,
      title: v.title,
      revision: createHash('sha256')
        .update(
          JSON.stringify([deploymentId, installation, packageName, version, v])
        )
        .digest('hex'),
    }))
  )
}

const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export async function readAddonView(
  deploymentId: string,
  addons: PublishedAddon[],
  request: { installation: string; id: string; revision: string },
  read: (operation: string, scopes: string[]) => Promise<unknown>
) {
  const summary = addonViews(deploymentId, addons).find(
    (v) =>
      v.installation === request.installation &&
      v.id === request.id &&
      v.revision === request.revision
  )
  if (!summary)
    throw new ForbiddenError('This addon view is no longer available')
  const view = addons
    .find((a) => a.installation === summary.installation)!
    .views.find((v) => v.id === summary.id)!
  const data = await read(view.operation, [...view.scopes])
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('Expected a record')
  const fields = view.fields.map(({ key, label, format, currency }) => {
    if (!Object.hasOwn(data, key)) throw new Error('Missing published field')
    const value = (data as Record<string, unknown>)[key]
    if (
      typeof value !== 'string' &&
      typeof value !== 'number' &&
      typeof value !== 'boolean'
    )
      throw new Error('Expected a scalar')
    if (format !== 'text' && !Number.isFinite(value))
      throw new Error('Expected a number')
    return {
      label,
      value:
        format === 'cents'
          ? new Intl.NumberFormat('en', { style: 'currency', currency }).format(
              Number(value) / 100
            )
          : String(value),
    }
  })
  const html =
    "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><style>:root{color-scheme:light dark;font:1rem system-ui}body{margin:1rem;overflow-wrap:anywhere}h2{font-size:1.05rem;margin:0}dl{display:flex;flex-flow:row wrap;gap:1.4rem}dt{font-size:.875rem;opacity:.76}dd{font-size:1.4rem;font-variant-numeric:tabular-nums;margin:0}</style><h2>" +
    escape(view.title) +
    '</h2><dl>' +
    fields
      .map(
        (f) =>
          '<div><dt>' +
          escape(f.label) +
          '</dt><dd>' +
          escape(f.value) +
          '</dd></div>'
      )
      .join('') +
    '</dl>'
  return { title: view.title, fields, html }
}
