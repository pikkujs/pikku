import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadSqliteRuntime } from '@pikku/migrator-sql/sqlite'
import { SqliteIntrospector } from '../../../../src/functions/db/sqlite/sqlite-introspector.js'

test('getColumns derives enumValues from CHECK (col IN (…)) constraints', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pikku-sqlite-enum-'))
  const runtime = await loadSqliteRuntime()
  const db = runtime.open(join(dir, 'test.db'))
  try {
    db.exec(`CREATE TABLE booking (
      booking_id TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('enquiry', 'reserved', 'confirmed')),
      kind TEXT CHECK ("kind" IN ('deposit', 'final')),
      note TEXT
    )`)
    const cols = await new SqliteIntrospector(db).getColumns('booking')
    const byName = Object.fromEntries(cols.map((c) => [c.name, c]))

    // column-level CHECK, bare and quoted column references both parse
    assert.deepEqual(byName.status.enumValues, [
      'enquiry',
      'reserved',
      'confirmed',
    ])
    assert.deepEqual(byName.kind.enumValues, ['deposit', 'final'])
    // no CHECK → stays a plain column
    assert.equal(byName.note.enumValues, undefined)
    assert.equal(byName.booking_id.enumValues, undefined)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('getColumns unescapes doubled single-quotes in CHECK enum values', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pikku-sqlite-enum-'))
  const runtime = await loadSqliteRuntime()
  const db = runtime.open(join(dir, 'test.db'))
  try {
    db.exec(`CREATE TABLE t (v TEXT CHECK (v IN ('a''b', 'plain')))`)
    const cols = await new SqliteIntrospector(db).getColumns('t')
    assert.deepEqual(cols.find((c) => c.name === 'v')?.enumValues, [
      "a'b",
      'plain',
    ])
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('getColumns ignores SQL comments inside a CHECK enum list', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pikku-sqlite-enum-'))
  const runtime = await loadSqliteRuntime()
  const db = runtime.open(join(dir, 'test.db'))
  try {
    // SQLite stores the CREATE TABLE text verbatim, comments and all, so a
    // comment annotating a value is part of what the parser reads back. An
    // apostrophe in one opens a string that swallows the rest of the list,
    // and a bracket in one closes the list early — either way the constraint
    // survives as a union that is wrong rather than as no union at all.
    db.exec(`CREATE TABLE assessment (
      status TEXT NOT NULL CHECK (status IN (
        'draft',      -- the clinician's working copy
        'submitted',  -- locked (see the report flow)
        'final'
      )),
      band TEXT CHECK (band IN (
        /* scored bands */
        'low',
        'high'
      ))
    )`)
    const cols = await new SqliteIntrospector(db).getColumns('assessment')
    const byName = Object.fromEntries(cols.map((c) => [c.name, c]))
    assert.deepEqual(byName.status.enumValues, ['draft', 'submitted', 'final'])
    assert.deepEqual(byName.band.enumValues, ['low', 'high'])
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('listTables leaves out the shadow tables a virtual table keeps its data in', async () => {
  const runtime = await loadSqliteRuntime()
  const db = runtime.open(':memory:')
  try {
    db.exec(`CREATE TABLE passages (id INTEGER PRIMARY KEY, body TEXT);
CREATE VIRTUAL TABLE passages_fts USING fts5(body);
`)
    assert.deepEqual(await new SqliteIntrospector(db).listTables(), [
      'passages',
      'passages_fts',
    ])
  } finally {
    db.close()
  }
})

test('getColumns reads each single-column CHECK by name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pikku-sqlite-checks-'))
  const runtime = await loadSqliteRuntime()
  const db = runtime.open(join(dir, 'test.db'))
  try {
    db.exec(`CREATE TABLE invoice (
      invoice_id TEXT PRIMARY KEY,
      status TEXT NOT NULL CONSTRAINT invoice_status_enum_check CHECK ("status" IN ('draft', 'it''s, paid')),
      qty INTEGER CONSTRAINT invoice_qty_min_check CHECK ("qty" >= 0) CONSTRAINT invoice_qty_max_check CHECK ("qty" <= 9),
      code TEXT CHECK (length(code) = 4),
      lo INTEGER,
      hi INTEGER,
      note TEXT,
      CONSTRAINT invoice_note_check CHECK (length(note) < 200),
      CONSTRAINT invoice_range_check CHECK (lo <= hi)
    )`)
    const byName = Object.fromEntries(
      (await new SqliteIntrospector(db).getColumns('invoice')).map((c) => [
        c.name,
        c,
      ])
    )
    assert.deepEqual(byName.status.checks, [
      {
        name: 'invoice_status_enum_check',
        expression: `"status" IN ('draft', 'it''s, paid')`,
      },
    ])
    assert.deepEqual(byName.status.enumValues, ['draft', "it's, paid"])
    assert.deepEqual(
      byName.qty.checks.map((c: { name: string }) => c.name),
      ['invoice_qty_min_check', 'invoice_qty_max_check']
    )
    // written without a name
    assert.deepEqual(byName.code.checks, [
      { name: '', expression: 'length(code) = 4' },
    ])
    // a table-level check naming one column belongs to it
    assert.deepEqual(byName.note.checks, [
      { name: 'invoice_note_check', expression: 'length(note) < 200' },
    ])
    // one across two columns belongs to neither
    assert.equal(byName.lo.checks, undefined)
    assert.equal(byName.hi.checks, undefined)
    assert.equal(byName.invoice_id.checks, undefined)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('generated expressions in stored SQLite DDL stop before trailing checks', async () => {
  const db = (await loadSqliteRuntime()).open(':memory:')
  try {
    db.exec(`CREATE TABLE t(a integer, b integer AS (a*2) VIRTUAL CHECK(b>0),
    [c] text AS (printf('(%d),)', abs(a))) STORED, "d" integer GENERATED ALWAYS AS (abs(a)) CHECK(d > 0))`)
    const columns = await new SqliteIntrospector(db).getColumns('t')
    assert.deepEqual(
      columns.slice(1).map((c) => c.generationExpression),
      ['a*2', "printf('(%d),)', abs(a))", 'abs(a)']
    )
  } finally {
    db.close()
  }
})
