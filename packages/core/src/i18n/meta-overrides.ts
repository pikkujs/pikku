/**
 * Translated meta text as per-key overrides of the English written in code.
 *
 * English stays the value in the generated meta. Another language is an
 * override tree authored in `i18n/<locale>.json`, nested kind → id → property,
 * which `pikku all` checks against the generated meta and the meta service
 * overlays only when a caller asks for a locale.
 */

/** A leaf is the translated text; a branch nests further (scope children, workflow nodes). */
export type MetaOverrideValue = string | { [key: string]: MetaOverrideValue }

/** The overrides for one meta entry, keyed by property. */
export type MetaOverrideEntry = { [property: string]: MetaOverrideValue }

/**
 * One locale's override tree: kind → id → property → text. Under `addon`, an
 * app overrides an installed add-on's text by the namespace it is wired under,
 * so `{ "addon": { "greeter": { "function": { "wave": { "title": "Winken" } } } } }`
 * retitles the `wave` function of the add-on wired as `greeter`.
 */
export type MetaOverrides = {
  [Kind in MetaOverrideKind]?: Record<string, MetaOverrideEntry>
} & {
  addon?: Record<string, MetaOverrides>
}

/** Options a meta getter takes to return its text in a language other than English. */
export interface MetaLocaleOptions {
  /** A BCP 47 tag such as `de` or `de-AT`. Omitted returns the English meta, unchanged. */
  locale?: string
}

type KindSpec = {
  /** Properties holding display text on the entry itself. */
  properties: readonly string[]
  /** A property whose value is a map of child entries with the same spec (scope trees). */
  children?: string
  /** A property whose value maps a workflow node id to its translated step name. */
  nodes?: boolean
}

/**
 * Every property that can be overridden, per meta kind. A property is
 * translatable only when it is display text a person reads; model-facing text
 * (agent instructions, MCP tool text) and identities (step names, ids) are not
 * in here.
 */
export const META_TRANSLATABLE_PROPERTIES = {
  function: { properties: ['title', 'summary', 'description'] },
  trigger: { properties: ['title', 'summary', 'description'] },
  messaging: { properties: ['title', 'summary', 'description'] },
  workflow: { properties: ['title', 'summary', 'description'], nodes: true },
  node: { properties: ['displayName', 'category', 'description'] },
  secret: { properties: ['displayName', 'description'] },
  variable: { properties: ['displayName', 'description'] },
  credential: { properties: ['displayName', 'description'] },
  keypair: { properties: ['displayName', 'description'] },
  scope: { properties: ['displayName', 'description'], children: 'scopes' },
  role: { properties: ['displayName', 'description'] },
  flag: { properties: ['description'] },
} as const satisfies Record<string, KindSpec>

/** A meta kind that carries translatable text. */
export type MetaOverrideKind = keyof typeof META_TRANSLATABLE_PROPERTIES

const NODE_KEY = 'node'
const ADDON_KEY = 'addon'

const isRecord = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** An own property of `object`, never one inherited from `Object.prototype` (`constructor`, `__proto__`). */
export const ownValue = (object: unknown, key: string): any =>
  isRecord(object) && Object.prototype.hasOwnProperty.call(object, key)
    ? object[key]
    : undefined

const kindSpec = (kind: string): KindSpec | undefined =>
  Object.prototype.hasOwnProperty.call(META_TRANSLATABLE_PROPERTIES, kind)
    ? (META_TRANSLATABLE_PROPERTIES as Record<string, KindSpec>)[kind]
    : undefined

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g

/** The `{name}` placeholders in a text, sorted and without duplicates. */
export const placeholdersOf = (text: string): string[] =>
  [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]!))].sort()

/** What a locale tag may look like: a language, then dash-separated subtags. */
export const LOCALE_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/

const MAX_LOCALE_LENGTH = 35

/**
 * The canonical form of a locale tag (`de-at` and `de_AT` both become
 * `de-AT`), or `null` when it is not a plain `language[-subtag…]` tag. A
 * locale reaches the file system only in this form, so a request-supplied
 * value such as `../../etc/passwd` can never name a path, and the same tag
 * finds the same file on a case-sensitive and a case-insensitive disk.
 */
export const canonicalLocale = (locale: unknown): string | null => {
  if (typeof locale !== 'string') return null
  const tag = locale.trim().replace(/_/g, '-')
  if (!tag || tag.length > MAX_LOCALE_LENGTH || !LOCALE_TAG.test(tag))
    return null
  let canonical: string
  try {
    canonical = Intl.getCanonicalLocales(tag)[0] ?? ''
  } catch {
    return null
  }
  return LOCALE_TAG.test(canonical) ? canonical : null
}

/**
 * The locales to try for `locale`, most specific first: `de-AT` gives
 * `['de-AT', 'de']`. English is the base the overrides sit on, so it is never
 * in the list; a caller falls back to it when no locale has the key. A value
 * that is not a locale tag gives `[]`, which is English.
 */
export const localeFallbackChain = (locale: string): string[] => {
  const canonical = canonicalLocale(locale)
  if (!canonical) return []
  const parts = canonical.split('-')
  const chain: string[] = []
  for (let i = parts.length; i > 0; i--) {
    chain.push(parts.slice(0, i).join('-'))
  }
  return chain
}

const mergeValue = (
  first: MetaOverrideValue | undefined,
  second: MetaOverrideValue | undefined
): MetaOverrideValue | undefined => {
  if (first === undefined) return second
  if (second === undefined) return first
  if (typeof first === 'string' || typeof second === 'string') return first
  const out: Record<string, MetaOverrideValue> = {}
  for (const [key, value] of Object.entries(second)) {
    if (key !== '__proto__') out[key] = value
  }
  for (const [key, value] of Object.entries(first)) {
    if (key === '__proto__') continue
    out[key] = mergeValue(value, ownValue(second, key))!
  }
  return out
}

/**
 * Merges override trees key by key; an earlier tree wins on every leaf both
 * set. Used for the locale chain (`de-AT` over `de`) and for an app's override
 * of an add-on over the add-on's own text.
 */
export const mergeMetaOverrides = (
  ...trees: Array<MetaOverrides | null | undefined>
): MetaOverrides => {
  let merged: MetaOverrideValue | undefined
  for (let i = trees.length - 1; i >= 0; i--) {
    const tree = trees[i]
    if (isRecord(tree)) merged = mergeValue(tree as MetaOverrideValue, merged)
  }
  return (isRecord(merged) ? merged : {}) as MetaOverrides
}

/**
 * A workflow node has text when it is a step: a DSL step (`stepName`, which is
 * its node id) or a graph node that runs a function. Control-flow nodes
 * (`flow: 'parallel'`, …) are structure and have none.
 */
const isTranslatableNode = (node: unknown): node is Record<string, any> =>
  isRecord(node) &&
  node.flow === undefined &&
  (typeof node.stepName === 'string' ||
    typeof node.func === 'string' ||
    typeof node.rpcName === 'string')

/** The text a node shows in the base language, which a translation's placeholders are checked against. */
const nodeEnglish = (nodeId: string, node: Record<string, any>): string =>
  typeof node.displayName === 'string'
    ? node.displayName
    : typeof node.stepName === 'string'
      ? node.stepName
      : nodeId

const overlayEntry = (
  spec: KindSpec,
  entry: Record<string, any>,
  overrides: MetaOverrideEntry
): Record<string, any> => {
  let out: Record<string, any> | undefined
  const set = (key: string, value: unknown) => {
    out ??= { ...entry }
    out[key] = value
  }
  for (const property of spec.properties) {
    const text = overrides[property]
    if (
      typeof text === 'string' &&
      text.trim() !== '' &&
      typeof entry[property] === 'string'
    ) {
      set(property, text)
    }
  }
  if (spec.children) {
    const children = entry[spec.children]
    const childOverrides = overrides[spec.children]
    if (isRecord(children) && isRecord(childOverrides)) {
      const next = overlayRecord(
        spec,
        children,
        childOverrides as Record<string, MetaOverrideEntry>
      )
      if (next !== children) set(spec.children, next)
    }
  }
  if (spec.nodes) {
    const nodeTexts = overrides[NODE_KEY]
    if (isRecord(nodeTexts)) {
      const nodes = entry.nodes
      if (isRecord(nodes)) {
        let nextNodes: Record<string, any> | undefined
        for (const [nodeId, text] of Object.entries(nodeTexts)) {
          const node = ownValue(nodes, nodeId)
          if (
            typeof text !== 'string' ||
            text.trim() === '' ||
            !isTranslatableNode(node)
          )
            continue
          nextNodes ??= { ...nodes }
          nextNodes[nodeId] = { ...node, displayName: text }
        }
        if (nextNodes) set('nodes', nextNodes)
      }
      if (Array.isArray(entry.plannedSteps)) {
        let changed = false
        const planned = entry.plannedSteps.map((step: any) => {
          const text = isRecord(step)
            ? ownValue(nodeTexts, step.stepName)
            : undefined
          if (typeof text !== 'string' || text.trim() === '') return step
          changed = true
          return { ...step, displayName: text }
        })
        if (changed) set('plannedSteps', planned)
      }
    }
  }
  return out ?? entry
}

const overlayRecord = <T extends Record<string, any>>(
  spec: KindSpec,
  meta: T,
  overrides: Record<string, MetaOverrideEntry>
): T => {
  let out: Record<string, any> | undefined
  for (const [id, entryOverrides] of Object.entries(overrides)) {
    const entry = ownValue(meta, id)
    if (!isRecord(entry) || !isRecord(entryOverrides)) continue
    const next = overlayEntry(spec, entry, entryOverrides)
    if (next !== entry) {
      out ??= { ...meta }
      out[id] = next
    }
  }
  return (out ?? meta) as T
}

/**
 * Returns `meta` with the text `overrides` translates put in place of the
 * English. Entries and properties the overrides leave out keep their English;
 * the input is never mutated, and with nothing to apply the same object comes
 * back. A translated workflow step is written to the node's `displayName`
 * (and the planned step's), never to `stepName`, which stays the step's
 * identity.
 *
 * @param kind - the meta kind `meta` holds, such as `function` or `secret`.
 * @param meta - the English meta for that kind, keyed by id.
 * @param overrides - one locale's override tree; only its `kind` branch is read.
 */
export const applyMetaOverrides = <T extends Record<string, any>>(
  kind: MetaOverrideKind,
  meta: T,
  overrides: MetaOverrides | null | undefined
): T => {
  const spec = kindSpec(kind)
  const branch = overrides?.[kind]
  if (!spec || !isRecord(meta) || !isRecord(branch)) return meta
  return overlayRecord(spec, meta, branch as Record<string, MetaOverrideEntry>)
}

/** Why an override was refused, or what about it deserves a look. */
export type MetaOverrideProblem =
  'orphan' | 'placeholder-mismatch' | 'invalid' | 'addon-in-addon'

/** One problem found in an override tree, addressed by its JSON path. */
export interface MetaOverrideFinding {
  problem: MetaOverrideProblem
  /** The path of the offending key, e.g. `['function', 'getUser', 'title']`. */
  path: string[]
  /** The closest real path, when the key looks like a typo of one. */
  nearest?: string[]
  /** The English the override translates, for a placeholder mismatch. */
  english?: string
  message: string
}

/** One leaf an override tree translates, with the English it replaces. */
export interface MetaOverrideLeaf {
  path: string[]
  text: string
  english: string
}

/** The result of checking an override tree against the English meta. */
export interface MetaOverrideCheck {
  findings: MetaOverrideFinding[]
  /** Every leaf that addresses real English text, refused or not. */
  leaves: MetaOverrideLeaf[]
}

/** The English meta to check overrides against, per kind. A kind left out has no entries. */
export type MetaOverrideEnglish = Partial<
  Record<MetaOverrideKind, Record<string, any>>
>

const distance = (a: string, b: string): number => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]!
      row[j] = Math.min(
        row[j]! + 1,
        row[j - 1]! + 1,
        prev + (a[i - 1]!.toLowerCase() === b[j - 1]!.toLowerCase() ? 0 : 1)
      )
      prev = current
    }
  }
  return row[b.length]!
}

const nearestOf = (key: string, candidates: string[]): string | undefined => {
  let best: string | undefined
  let bestScore = Infinity
  for (const candidate of candidates) {
    const score = distance(key, candidate)
    if (score < bestScore) {
      best = candidate
      bestScore = score
    }
  }
  if (best === undefined) return undefined
  return bestScore <= Math.max(2, Math.floor(best.length / 3))
    ? best
    : undefined
}

/** A path written the way diagnostics and the stale lock print it: `function.getUser.title`. */
export const metaOverridePathToString = (path: string[]): string =>
  path.join('.')

const describe = (path: string[]) => `'${metaOverridePathToString(path)}'`

/**
 * Checks one locale's override tree against the English meta it overrides.
 *
 * Refuses an override that addresses no real entry or property (`orphan`,
 * with the nearest real path when there is one), a text whose `{name}`
 * placeholders differ from the English (`placeholder-mismatch`), a value that
 * is not a string or an object where one belongs (`invalid`), and an `addon`
 * branch where none is allowed (`addon-in-addon`). A translation that is
 * missing is never a finding: the English shows.
 *
 * `addons` holds, per namespace, the English of each installed add-on an app's
 * `addon.<namespace>` branch is checked against (`null` for an installed
 * add-on whose meta could not be found, such as one not built yet); pass `false` for a package
 * that may not override others (an add-on itself).
 */
export const checkMetaOverrides = (
  overrides: unknown,
  english: MetaOverrideEnglish,
  addons: Record<string, MetaOverrideEnglish | null> | false = {}
): MetaOverrideCheck => {
  const findings: MetaOverrideFinding[] = []
  const leaves: MetaOverrideLeaf[] = []
  if (!isRecord(overrides)) {
    findings.push({
      problem: 'invalid',
      path: [],
      message: 'An i18n catalog is a JSON object of kind → id → property.',
    })
    return { findings, leaves }
  }

  const orphan = (path: string[], candidates: string[], what: string) => {
    const near = nearestOf(path[path.length - 1]!, candidates)
    const nearest = near ? [...path.slice(0, -1), near] : undefined
    findings.push({
      problem: 'orphan',
      path,
      nearest,
      message:
        `${describe(path)} overrides ${what} that does not exist` +
        (nearest
          ? `; did you mean ${describe(nearest)}?`
          : candidates.length
            ? `; known: ${candidates.slice(0, 8).join(', ')}${candidates.length > 8 ? ', …' : ''}.`
            : '.'),
    })
  }

  const invalid = (path: string[], expected: string) =>
    findings.push({
      problem: 'invalid',
      path,
      message: `${describe(path)} must be ${expected}.`,
    })

  const leaf = (path: string[], text: unknown, englishText: unknown) => {
    if (typeof text !== 'string') return invalid(path, 'a string')
    if (text.trim() === '')
      return invalid(
        path,
        'not empty; delete the key to show the English instead of blanking it'
      )
    if (typeof englishText !== 'string') return
    leaves.push({ path, text, english: englishText })
    const expected = placeholdersOf(englishText)
    const actual = placeholdersOf(text)
    if (expected.join('\u0000') !== actual.join('\u0000')) {
      const show = (names: string[]) =>
        names.length ? names.map((n) => `{${n}}`).join(', ') : 'none'
      findings.push({
        problem: 'placeholder-mismatch',
        path,
        english: englishText,
        message: `${describe(path)} has placeholders ${show(actual)}, but the English "${englishText}" has ${show(expected)}.`,
      })
    }
  }

  const checkEntry = (
    spec: KindSpec,
    path: string[],
    entryOverrides: unknown,
    entry: Record<string, any>
  ) => {
    if (!isRecord(entryOverrides))
      return invalid(path, 'an object of property → text')
    const present = spec.properties.filter(
      (property) => typeof entry[property] === 'string'
    )
    const keys = [
      ...present,
      ...(spec.children && isRecord(entry[spec.children])
        ? [spec.children]
        : []),
      ...(spec.nodes && isRecord(entry.nodes) ? [NODE_KEY] : []),
    ]
    for (const [key, value] of Object.entries(entryOverrides)) {
      const at = [...path, key]
      if (spec.children && key === spec.children) {
        const children = entry[spec.children]
        if (!isRecord(children)) {
          orphan(at, keys, 'a property')
          continue
        }
        if (!isRecord(value)) {
          invalid(at, 'an object of child → overrides')
          continue
        }
        for (const [child, childOverrides] of Object.entries(value)) {
          const childEntry = ownValue(children, child)
          if (!isRecord(childEntry)) {
            orphan([...at, child], Object.keys(children), 'an entry')
            continue
          }
          checkEntry(spec, [...at, child], childOverrides, childEntry)
        }
        continue
      }
      if (spec.nodes && key === NODE_KEY) {
        const nodes = entry.nodes
        if (!isRecord(nodes)) {
          orphan(at, keys, 'a property')
          continue
        }
        if (!isRecord(value)) {
          invalid(at, 'an object of node id → step name')
          continue
        }
        for (const [nodeId, text] of Object.entries(value)) {
          const node = ownValue(nodes, nodeId)
          if (!isTranslatableNode(node)) {
            orphan(
              [...at, nodeId],
              Object.keys(nodes).filter((id) => isTranslatableNode(nodes[id])),
              'a workflow step'
            )
            continue
          }
          leaf([...at, nodeId], text, nodeEnglish(nodeId, node))
        }
        continue
      }
      if (!present.includes(key)) {
        orphan(at, keys, 'a property')
        continue
      }
      leaf(at, value, entry[key])
    }
  }

  const checkTree = (
    tree: Record<string, unknown>,
    base: string[],
    meta: MetaOverrideEnglish,
    addonEnglish: Record<string, MetaOverrideEnglish | null> | false
  ) => {
    for (const [kind, branch] of Object.entries(tree)) {
      const at = [...base, kind]
      if (kind === ADDON_KEY) {
        if (addonEnglish === false) {
          findings.push({
            problem: 'addon-in-addon',
            path: at,
            message: `${describe(at)}: only an app overrides an add-on's text; an add-on translates its own text at the top level.`,
          })
          continue
        }
        if (!isRecord(branch)) {
          invalid(at, 'an object of namespace → overrides')
          continue
        }
        for (const [namespace, addonTree] of Object.entries(branch)) {
          const addonMeta = ownValue(addonEnglish, namespace)
          if (addonMeta === null) {
            findings.push({
              problem: 'orphan',
              path: [...at, namespace],
              message: `${describe([...at, namespace])}: the add-on installed as '${namespace}' has no meta that could be found (is it built yet?), so its overrides cannot be checked. Build the add-on, then run pikku again.`,
            })
            continue
          }
          if (!addonMeta) {
            orphan(
              [...at, namespace],
              Object.keys(addonEnglish),
              'an installed add-on'
            )
            continue
          }
          if (!isRecord(addonTree)) {
            invalid([...at, namespace], 'an object of kind → id → property')
            continue
          }
          checkTree(addonTree, [...at, namespace], addonMeta, false)
        }
        continue
      }
      const spec = kindSpec(kind)
      if (!spec) {
        orphan(
          at,
          [...Object.keys(META_TRANSLATABLE_PROPERTIES), ADDON_KEY],
          'a meta kind'
        )
        continue
      }
      if (!isRecord(branch)) {
        invalid(at, 'an object of id → overrides')
        continue
      }
      const entries = meta[kind as MetaOverrideKind] ?? {}
      for (const [id, entryOverrides] of Object.entries(branch)) {
        const entry = ownValue(entries, id)
        if (!isRecord(entry)) {
          orphan([...at, id], Object.keys(entries), 'an entry')
          continue
        }
        checkEntry(spec, [...at, id], entryOverrides, entry)
      }
    }
  }

  checkTree(overrides, [], english, addons)
  return { findings, leaves }
}
