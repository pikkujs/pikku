import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  PostgresIntrospector,
  type QueryClient,
} from '../../../../src/functions/db/postgres/postgres-introspector.js'
import { generateSchemaTypes } from '../../../../src/functions/db/db-codegen.js'

interface PgColumnRow {
  column_name: string
  data_type: string
  udt_name: string
  is_nullable: string
  column_default: string | null
  is_generated: string
  is_pk: boolean
}

function row(
  partial: Partial<PgColumnRow> & { column_name: string }
): PgColumnRow {
  return {
    data_type: 'text',
    udt_name: 'text',
    is_nullable: 'YES',
    column_default: null,
    is_generated: 'NEVER',
    is_pk: false,
    ...partial,
  }
}

function fakeClient(rows: PgColumnRow[]) {
  return {
    async query<T = unknown>(sql: string): Promise<{ rows: T[] }> {
      // Only the column query has rows; the constraint sweep finds no checks.
      return { rows: (/pg_constraint/.test(sql) ? [] : rows) as unknown as T[] }
    },
    async end(): Promise<void> {},
  }
}

test('getColumns captures the element type of a text[] array column', async () => {
  const client = fakeClient([
    row({ column_name: 'tags', data_type: 'ARRAY', udt_name: '_text' }),
  ])
  const cols = await new PostgresIntrospector(client).getColumns(
    'public.widget'
  )
  assert.equal(cols[0]!.type, 'text[]')
})

test('getColumns captures the element type of an integer[] array column', async () => {
  const client = fakeClient([
    row({ column_name: 'scores', data_type: 'ARRAY', udt_name: '_int4' }),
  ])
  const cols = await new PostgresIntrospector(client).getColumns('widget')
  assert.equal(cols[0]!.type, 'int4[]')
})

test('getColumns leaves scalar column types unchanged', async () => {
  const client = fakeClient([
    row({ column_name: 'name', data_type: 'text', udt_name: 'text' }),
  ])
  const cols = await new PostgresIntrospector(client).getColumns('widget')
  assert.equal(cols[0]!.type, 'text')
})

interface TrackingClient extends QueryClient {
  stats: { maxConcurrent: number; total: number }
}

/**
 * A fake node-postgres `Client` that mimics a single physical connection: it
 * records how many queries are in flight at once (`maxConcurrent`) and the total
 * number of round-trips. Overlapping `query()` calls — the bug this guards
 * against — push `maxConcurrent` above 1.
 */
function makeTrackingClient(tableCount: number): TrackingClient {
  const tables = Array.from({ length: tableCount }, (_, i) => `table_${i}`)
  let active = 0
  const stats = { maxConcurrent: 0, total: 0 }

  const columnRow = (table: string) => [
    {
      table_schema: 'public',
      table_name: table,
      column_name: 'id',
      data_type: 'integer',
      udt_name: 'int4',
      is_nullable: 'NO',
      column_default: `nextval('${table}_id_seq'::regclass)`,
      is_generated: 'NEVER',
      is_pk: true,
    },
    {
      table_schema: 'public',
      table_name: table,
      column_name: 'name',
      data_type: 'text',
      udt_name: 'text',
      is_nullable: 'YES',
      column_default: null,
      is_generated: 'NEVER',
      is_pk: false,
    },
    {
      table_schema: 'public',
      table_name: table,
      column_name: 'created_at',
      data_type: 'timestamp without time zone',
      udt_name: 'timestamp',
      is_nullable: 'NO',
      column_default: 'now()',
      is_generated: 'NEVER',
      is_pk: false,
    },
  ]

  const rowsFor = (sql: string, params?: unknown[]): unknown[] => {
    const s = sql.replace(/\s+/g, ' ')
    if (s.includes('referential_constraints')) return []
    if (s.includes('information_schema.columns')) {
      if (params && params.length) {
        const table = params[0] as string
        return columnRow(table)
      }
      return tables.flatMap((t) => columnRow(t))
    }
    if (s.includes('pg_enum')) return []
    if (s.includes('information_schema.tables')) {
      return tables.map((t) => ({ table_schema: 'public', table_name: t }))
    }
    return []
  }

  async function query<T = unknown>(
    sql: string,
    params?: unknown[]
  ): Promise<{ rows: T[] }> {
    stats.total++
    active++
    stats.maxConcurrent = Math.max(stats.maxConcurrent, active)
    await new Promise((resolve) => setImmediate(resolve))
    active--
    return { rows: rowsFor(sql, params) as T[] }
  }

  return { query, end: async () => {}, stats }
}

async function introspect(client: QueryClient) {
  const dir = mkdtempSync(join(tmpdir(), 'pg-introspect-'))
  const introspector = new PostgresIntrospector(client)
  await introspector.connect()
  try {
    return await generateSchemaTypes(introspector, {
      outFile: join(dir, 'schema.gen.ts'),
      coercionFile: join(dir, 'coercion.gen.ts'),
      schemaJsonFile: join(dir, 'schema.gen.json'),
      dialect: 'postgres',
    })
  } finally {
    await introspector.close()
  }
}

test('introspection never overlaps queries on a single connection', async () => {
  const client = makeTrackingClient(30)
  const result = await introspect(client)
  assert.equal(result.tables.length, 30)
  assert.equal(
    client.stats.maxConcurrent,
    1,
    `expected no overlapping queries on the single Client, saw ${client.stats.maxConcurrent} concurrent`
  )
})

test('introspection query count is independent of table count', async () => {
  const small = makeTrackingClient(3)
  const large = makeTrackingClient(40)
  await introspect(small)
  await introspect(large)
  assert.equal(
    small.stats.total,
    large.stats.total,
    `expected a constant number of round-trips regardless of schema size, ` +
      `got ${small.stats.total} for 3 tables vs ${large.stats.total} for 40`
  )
})

/**
 * A real Postgres, so the constraint text under test is what Postgres actually
 * stores rather than what we guessed it stores: `IN (…)` is not preserved, it
 * is rewritten as `= ANY (ARRAY[…])` with every element cast to the column's
 * type, and the cast differs between `text` and `varchar`.
 */
async function pgliteClient(ddl: string): Promise<QueryClient> {
  const { PGlite } = await import('@electric-sql/pglite')
  const db = await PGlite.create()
  await db.exec(ddl)
  return {
    async query<T = unknown>(sql: string, params?: unknown[]) {
      const result = await db.query(sql, params as any[])
      return { rows: result.rows as T[] }
    },
    async end() {
      await db.close()
    },
  }
}

test('getColumns types a CHECK (col IN (…)) constraint as an enum', async () => {
  const client = await pgliteClient(`CREATE TABLE assessment (
    assessment_id text PRIMARY KEY,
    status text NOT NULL CHECK (status IN ('draft', 'submitted', 'final')),
    band varchar(20) CHECK (band IN ('low', 'high')),
    score int CHECK (score > 0),
    stage text CHECK (stage NOT IN ('retired')),
    note text
  )`)
  try {
    const byName = Object.fromEntries(
      (await new PostgresIntrospector(client).getColumns('assessment')).map(
        (c) => [c.name, c]
      )
    )
    assert.deepEqual(byName.status!.enumValues, ['draft', 'submitted', 'final'])
    // varchar carries a different cast in the constraint text than text does
    assert.deepEqual(byName.band!.enumValues, ['low', 'high'])
    // a range is not an enumeration
    assert.equal(byName.score!.enumValues, undefined)
    // nor is an exclusion — `NOT IN` normalises to `<> ALL (ARRAY[…])`
    assert.equal(byName.stage!.enumValues, undefined)
    assert.equal(byName.note!.enumValues, undefined)
  } finally {
    await client.end()
  }
})

test('getAllColumns types CHECK enums across every table in one sweep', async () => {
  const client = await pgliteClient(`
    CREATE TABLE assessment (
      status text NOT NULL CHECK (status IN ('draft', 'final'))
    );
    CREATE TABLE report (
      band text CHECK (band IN ('low', 'mid', 'high')),
      note text
    );
  `)
  try {
    const byTable = await new PostgresIntrospector(client).getAllColumns()
    const status = byTable.get('assessment')!.find((c) => c.name === 'status')
    const band = byTable.get('report')!.find((c) => c.name === 'band')
    const note = byTable.get('report')!.find((c) => c.name === 'note')
    assert.deepEqual(status!.enumValues, ['draft', 'final'])
    assert.deepEqual(band!.enumValues, ['low', 'mid', 'high'])
    assert.equal(note!.enumValues, undefined)
  } finally {
    await client.end()
  }
})

test('getColumns and getAllColumns read each single-column CHECK by name', async () => {
  const client = await pgliteClient(`
    CREATE TABLE invoice (
      invoice_id text PRIMARY KEY,
      status text NOT NULL CONSTRAINT invoice_status_enum_check CHECK (status IN ('draft', 'sent')),
      qty integer CONSTRAINT invoice_qty_min_check CHECK (qty >= 0),
      lo integer,
      hi integer,
      CHECK (lo <= hi)
    )`)
  try {
    const introspector = new PostgresIntrospector(client)
    const one = await introspector.getColumns('invoice')
    const all = (await introspector.getAllColumns()).get('invoice')!
    for (const cols of [one, all]) {
      const byName = Object.fromEntries(cols.map((c) => [c.name, c]))
      assert.deepEqual(byName.qty!.checks, [
        { name: 'invoice_qty_min_check', expression: 'qty >= 0' },
      ])
      assert.equal(byName.status!.checks![0]!.name, 'invoice_status_enum_check')
      assert.match(
        byName.status!.checks![0]!.expression,
        /ANY \(ARRAY\['draft'/
      )
      assert.deepEqual(byName.status!.enumValues, ['draft', 'sent'])
      // across two columns: belongs to neither
      assert.equal(byName.lo!.checks, undefined)
      assert.equal(byName.invoice_id!.checks, undefined)
    }
  } finally {
    await client.end()
  }
})

test('a multi-column CHECK is not read as an enum for either column', async () => {
  // `conkey` holds both columns, so neither one is constrained to the list on
  // its own — typing either as a union would be a claim the constraint never
  // made.
  const client = await pgliteClient(`CREATE TABLE t (
    a text,
    b text,
    CHECK (a IN ('x', 'y') AND b IN ('p', 'q'))
  )`)
  try {
    const cols = await new PostgresIntrospector(client).getColumns('t')
    assert.equal(cols.find((c) => c.name === 'a')!.enumValues, undefined)
    assert.equal(cols.find((c) => c.name === 'b')!.enumValues, undefined)
  } finally {
    await client.end()
  }
})

/**
 * Wraps a PGlite client so the SQL `getAllColumns` actually sends can be read
 * back and planned. Guessing at the query text would guard a copy of it rather
 * than the one that runs.
 */
function planCapturingClient(inner: QueryClient): QueryClient & {
  columnsPlan(): Promise<string>
} {
  let columnsSql: string | undefined
  return {
    async query<T = unknown>(sql: string, params?: unknown[]) {
      if (sql.includes('pk_cols')) columnsSql = sql
      return inner.query<T>(sql, params)
    },
    end: () => inner.end(),
    async columnsPlan() {
      assert.ok(columnsSql, 'getAllColumns never queried for columns')
      const plan = await inner.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN ${columnsSql}`
      )
      return plan.rows.map((r) => r['QUERY PLAN']).join('\n')
    },
  }
}

test('getAllColumns keeps the primary-key CTE out of the join', async () => {
  // Referenced once, Postgres 12+ inlines a CTE unless it is fenced — and an
  // inlined `pk_cols` is re-derived per row, which is quadratic in table count.
  // A materialised CTE is computed once and shows as its own `CTE pk_cols` node
  // in the plan; an inlined one leaves no node at all.
  const client = planCapturingClient(
    await pgliteClient(`
      CREATE TABLE person (person_id serial PRIMARY KEY, name text);
      CREATE TABLE note (note_id serial PRIMARY KEY, body text);
    `)
  )
  try {
    const byTable = await new PostgresIntrospector(client).getAllColumns()
    assert.equal(
      byTable.get('person')!.find((c) => c.name === 'person_id')!.pk,
      true
    )
    const plan = await client.columnsPlan()
    assert.match(
      plan,
      /CTE pk_cols/,
      `expected pk_cols to be materialised into its own CTE node, got:\n` +
        plan.split('\n').slice(0, 6).join('\n')
    )
  } finally {
    await client.end()
  }
})

test('getColumns finds the checks of a table asked for as public.<table>', async () => {
  const client = await pgliteClient(
    `CREATE TABLE gadget (qty int CONSTRAINT gadget_qty_min_check CHECK (qty >= 0))`
  )
  try {
    for (const name of ['gadget', 'public.gadget']) {
      const qty = (
        await new PostgresIntrospector(client).getColumns(name)
      ).find((c) => c.name === 'qty')
      assert.deepEqual(
        qty!.checks,
        [{ name: 'gadget_qty_min_check', expression: 'qty >= 0' }],
        name
      )
    }
  } finally {
    await client.end()
  }
})
