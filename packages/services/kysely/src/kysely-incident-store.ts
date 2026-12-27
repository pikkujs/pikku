import type { IncidentStore, IncidentState } from '@pikku/core/incidents'
import type { Kysely } from 'kysely'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { INSERTED, insertOrIgnore, upsert } from './kysely-upsert.js'
import { incidentsSchema, requirePikkuSchema } from './schema/index.js'

/** Rows per statement, to stay inside every engine's bound parameter limit. */
const BATCH = 200

/**
 * Items per row. One item a row would make each write minimal and each read,
 * which needs every item, several times slower.
 */
const CHUNK = 64

/** The lists of a group that grow, stored in chunks. */
const LISTS = [
  'issues',
  'incidents',
  'history',
  'deliveries',
  'receipts',
  'commands',
  'samples',
  'reports',
] as const
type List = (typeof LISTS)[number]

/** Everything else in the group, in one row. */
const REST = 'state'

/** What the database held when a state was read. */
interface StoredList {
  /** Each chunk's JSON, by position. */
  chunks: Map<number, string>
  /** The chunk each item was read from. */
  home: Map<object, number>
}
type Stored = Record<List, StoredList> & { rest: string }

const emptyList = (): StoredList => ({ chunks: new Map(), home: new Map() })

const listsOf = (state: IncidentState): Record<List, object[]> => ({
  issues: state.issues,
  incidents: state.incidents,
  history: state.history,
  deliveries: state.deliveries,
  receipts: state.receipts ?? [],
  commands: state.commands,
  samples: state.samples,
  reports: state.check?.reports ?? [],
})

const restOf = ({ receipts, check, ...state }: IncidentState) =>
  JSON.stringify({
    ...state,
    issues: [],
    incidents: [],
    history: [],
    deliveries: [],
    commands: [],
    samples: [],
    ...(receipts && { receipts: [] }),
    ...(check && {
      check: { ...check, ...(check.reports && { reports: [] }) },
    }),
  })

/**
 * A list as chunks by position. Stored items stay in their chunk. New ones join
 * the chunk beside them, or start another once it is full: before the first
 * stored item (`issues` and `incidents` are newest first) or after the last.
 * Returns nothing when the stored order no longer holds.
 */
const chunked = (items: object[], home: Map<object, number>) => {
  const size = new Map<number, number>()
  for (const item of items) {
    const at = home.get(item)
    if (at !== undefined) size.set(at, (size.get(at) ?? 0) + 1)
  }
  const join = (at: number) => size.set(at, (size.get(at) ?? 0) + 1)
  const full = (at: number) => (size.get(at) ?? 0) >= CHUNK
  const found = items.findIndex((item) => home.has(item))
  const first = found === -1 ? 0 : found
  let storedLeft = [...size.values()].reduce((sum, n) => sum + n, 0)
  const positions: number[] = []
  let at = home.get(items[first]!) ?? 0
  for (let i = first - 1; i >= 0; i--) {
    if (full(at)) at--
    join(at)
    positions[i] = at
  }
  at = home.get(items[first]!) ?? 0
  for (let i = first; i < items.length; i++) {
    const stored = home.get(items[i]!)
    if (stored !== undefined) {
      if (stored < at) return
      at = stored
      storedLeft--
    } else {
      // Between stored items there may be no free position, so overfill.
      if (full(at) && storedLeft === 0) at++
      join(at)
    }
    positions[i] = at
  }
  const chunks = new Map<number, object[]>()
  items.forEach((item, i) => {
    const chunk = chunks.get(positions[i]!)
    if (chunk) chunk.push(item)
    else chunks.set(positions[i]!, [item])
  })
  return chunks
}

const parse = (value: unknown) =>
  typeof value === 'string' ? JSON.parse(value) : value

async function groupId(key: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(key)
  )
  return Array.from(new Uint8Array(digest), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('')
}

/**
 * Keeps a group's issues, incidents, events and outcomes in small chunks, so a
 * write costs what changed and not what the group has accumulated.
 */
export class KyselyIncidentStore implements IncidentStore {
  private initialized = false
  private readonly stored = new WeakMap<IncidentState, Stored>()
  constructor(private readonly db: Kysely<KyselyPikkuDB>) {}
  async init() {
    if (this.initialized) return
    await requirePikkuSchema(this.db, incidentsSchema)
    this.initialized = true
  }
  async read(key: string) {
    await this.init()
    // One statement, so the revision and the entries are of the same moment.
    const rows = await this.db
      .selectFrom('pikkuIncidentGroup as g')
      .innerJoin('pikkuIncidentEntry as e', 'e.groupId', 'g.groupId')
      .select(['g.revision', 'e.kind', 'e.position', 'e.value'])
      .where('g.groupId', '=', await groupId(key))
      .orderBy('e.position')
      .execute()
    const rest = rows.find((row) => row.kind === REST)
    if (!rest) return
    const state: IncidentState = parse(rest.value)
    const lists = listsOf(state)
    const stored = {
      rest: JSON.stringify(state),
      ...Object.fromEntries(LISTS.map((list) => [list, emptyList()])),
    } as Stored
    for (const row of rows) {
      if (row.kind === REST) continue
      const list = row.kind as List
      const position = Number(row.position)
      const items: object[] = parse(row.value)
      for (const item of items) {
        lists[list].push(item)
        stored[list].home.set(item, position)
      }
      stored[list].chunks.set(
        position,
        typeof row.value === 'string' ? row.value : JSON.stringify(items)
      )
    }
    this.stored.set(state, stored)
    return { revision: Number(rest.revision), state }
  }
  async compareAndSet(key: string, revision: number, state: IncidentState) {
    await this.init()
    const token = await groupId(key)
    const write = async (trx: Kysely<KyselyPikkuDB>) => {
      // Taking the revision first locks the group until the entries are in.
      if (!(await this.advance(trx, token, revision))) return false
      await this.writeChanges(trx, token, state, revision)
      return true
    }
    return this.db.isTransaction
      ? write(this.db)
      : this.db.transaction().execute(write)
  }
  private async advance(
    trx: Kysely<KyselyPikkuDB>,
    token: string,
    revision: number
  ) {
    if (revision === 0) {
      const result = await insertOrIgnore(
        trx
          .insertInto('pikkuIncidentGroup')
          .values({ groupId: token, revision: 1 }),
        ['groupId']
      ).executeTakeFirstOrThrow()
      return Number(result.numInsertedOrUpdatedRows) === 1
    }
    const result = await trx
      .updateTable('pikkuIncidentGroup')
      .set({ revision: revision + 1 })
      .where('groupId', '=', token)
      .where('revision', '=', revision)
      .executeTakeFirstOrThrow()
    return Number(result.numUpdatedRows) === 1
  }
  private async writeChanges(
    trx: Kysely<KyselyPikkuDB>,
    token: string,
    state: IncidentState,
    revision: number
  ) {
    const stored = this.stored.get(state)
    const changed: KyselyPikkuDB['pikkuIncidentEntry'][] = []
    const lists = listsOf(state)
    const rest = restOf(state)
    if (rest !== stored?.rest)
      changed.push({ groupId: token, kind: REST, position: 0, value: rest })
    for (const kind of LISTS) {
      const before = stored?.[kind] ?? emptyList()
      const kept = stored && chunked(lists[kind], before.home)
      const chunks = kept ?? chunked(lists[kind], new Map())!
      const entries = () =>
        trx
          .deleteFrom('pikkuIncidentEntry')
          .where('groupId', '=', token)
          .where('kind', '=', kind)
      if (kept) {
        const removed = [...before.chunks.keys()].filter((at) => !kept.has(at))
        for (let i = 0; i < removed.length; i += BATCH)
          await entries()
            .where('position', 'in', removed.slice(i, i + BATCH))
            .execute()
      } else if (revision > 0) {
        // A state from elsewhere, or a reordered list: replace the rows.
        await entries().execute()
      }
      for (const [position, items] of chunks) {
        const value = JSON.stringify(items)
        if (!kept || before.chunks.get(position) !== value)
          changed.push({ groupId: token, kind, position, value })
      }
    }
    for (let i = 0; i < changed.length; i += BATCH)
      await upsert(
        trx
          .insertInto('pikkuIncidentEntry')
          .values(changed.slice(i, i + BATCH)),
        ['groupId', 'kind', 'position'],
        { value: INSERTED }
      ).execute()
  }
}
