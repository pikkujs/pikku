import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import type { TablesDeclaration } from '@pikku/core/db'
import {
  tableRenameStatements,
  type ExistingObjects,
} from '../../../src/functions/db/table-rename.js'

const declaration = {
  columns: {
    id: { type: 'integer', primaryKey: true },
    title: { type: 'text', unique: true },
    ownerId: { type: 'integer', references: 'owner.id' },
  },
  indexes: [{ columns: ['title'] }, { columns: ['ownerId'], name: 'mine' }],
} as unknown as TablesDeclaration[string]

const FOREIGN_KEY =
  'constraint `dashboard_owner_id_fk` foreign key (`owner_id`) references `owner` (`id`) on delete restrict'

const run = (
  dialect: 'sqlite' | 'postgres' | 'mysql',
  existing: Partial<ExistingObjects>,
  desiredSql: string,
  declared: TablesDeclaration[string] = declaration
) => {
  const q =
    dialect === 'mysql' ? (n: string) => `\`${n}\`` : (n: string) => `"${n}"`
  return tableRenameStatements({
    dialect,
    rename: { from: 'desk', to: 'dashboard' },
    declaration: declared,
    desiredSql,
    existing: {
      indexes: new Set(),
      triggers: new Set(),
      foreignKeys: new Set(),
      notNulls: new Map(),
      ...existing,
    },
    quote: q,
    qualify: q,
    qualifyObject: q,
  })
}

const INDEXES = `create index "dashboard_title_idx" on "dashboard" ("title");
create index "mine" on "dashboard" ("owner_id");`

describe('tableRenameStatements', () => {
  test('postgres renames in place, and leaves a name the author wrote alone', () => {
    const { statements, kept } = run(
      'postgres',
      {
        indexes: new Set([
          'desk_title_idx',
          'mine',
          'desk_pkey',
          'desk_title_key',
        ]),
        foreignKeys: new Set(['desk_owner_id_fkey']),
      },
      INDEXES
    )
    assert.deepEqual(statements, [
      'ALTER TABLE "desk" RENAME TO "dashboard";',
      'ALTER INDEX "desk_title_idx" RENAME TO "dashboard_title_idx";',
      guarded('desk_id_not_null', 'dashboard_id_not_null'),
      'ALTER TABLE "dashboard" RENAME CONSTRAINT "desk_pkey" TO "dashboard_pkey";',
      'ALTER TABLE "dashboard" RENAME CONSTRAINT "desk_title_key" TO "dashboard_title_key";',
      'ALTER TABLE "dashboard" RENAME CONSTRAINT "desk_owner_id_fkey" TO "dashboard_owner_id_fkey";',
    ])
    assert.ok(kept.has('dashboard_title_idx'))
    assert.ok(!kept.has('mine'))
  })

  test('a name the migrations never held, or already hold, is not renamed', () => {
    const { statements } = run(
      'postgres',
      { indexes: new Set(['dashboard_title_idx', 'desk_title_idx']) },
      INDEXES
    )
    // Only the guarded NOT NULL rename remains, which does nothing where there is none.
    assert.deepEqual(statements, [
      'ALTER TABLE "desk" RENAME TO "dashboard";',
      guarded('desk_id_not_null', 'dashboard_id_not_null'),
    ])
  })

  test('mysql renames indexes and swaps a foreign key for one under the new name', () => {
    const { statements } = run(
      'mysql',
      {
        indexes: new Set(['desk_title_idx', 'desk_owner_id_fk']),
        foreignKeys: new Set(['desk_owner_id_fk']),
      },
      `create index \`dashboard_title_idx\` on \`dashboard\` (\`title\`);
create table \`dashboard\` (\`id\` integer, ${FOREIGN_KEY});`
    )
    assert.deepEqual(statements, [
      'ALTER TABLE `desk` RENAME TO `dashboard`;',
      'ALTER TABLE `dashboard` RENAME INDEX `desk_title_idx` TO `dashboard_title_idx`;',
      'ALTER TABLE `dashboard` DROP FOREIGN KEY `desk_owner_id_fk`;',
      'ALTER TABLE `dashboard` RENAME INDEX `desk_owner_id_fk` TO `dashboard_owner_id_fk`;',
      `ALTER TABLE \`dashboard\` ADD ${FOREIGN_KEY};`,
    ])
  })

  test('sqlite drops the index before the table moves and keeps nothing', () => {
    const { statements, kept } = run(
      'sqlite',
      { indexes: new Set(['desk_title_idx']) },
      INDEXES
    )
    assert.deepEqual(statements, [
      'DROP INDEX "desk_title_idx";',
      'ALTER TABLE "desk" RENAME TO "dashboard";',
    ])
    assert.equal(kept.size, 0)
  })

  const guarded = (from: string, to: string, table = '"dashboard"') =>
    `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${table}'::regclass AND conname = '${from}' AND contype = 'n') THEN ALTER TABLE ${table} RENAME CONSTRAINT "${from}" TO "${to}"; END IF; END $$;`

  test('postgres renames NOT NULL constraints with a guard, scratch database empty or not', () => {
    const notNulls = {
      columns: {
        id: { type: 'integer', primaryKey: true },
        title: { type: 'text', required: true },
        note: { type: 'text' },
      },
    } as unknown as TablesDeclaration[string]
    const expected = [
      'ALTER TABLE "desk" RENAME TO "dashboard";',
      guarded('desk_id_not_null', 'dashboard_id_not_null'),
      'ALTER TABLE "dashboard" RENAME CONSTRAINT "desk_pkey" TO "dashboard_pkey";',
      guarded('desk_title_not_null', 'dashboard_title_not_null'),
    ]
    const pre18 = run(
      'postgres',
      { indexes: new Set(['desk_pkey']) },
      '',
      notNulls
    )
    assert.deepEqual(pre18.statements, expected)
    const pg18 = run(
      'postgres',
      {
        indexes: new Set(['desk_pkey']),
        notNulls: new Map([
          [
            'desk',
            new Map([
              ['id', 'desk_id_not_null'],
              ['title', 'desk_title_not_null'],
            ]),
          ],
        ]),
      },
      '',
      notNulls
    )
    assert.deepEqual(pg18.statements, expected)
  })

  test('a NOT NULL constraint is found by its column when its name is not the derived one', () => {
    const one = {
      columns: { title: { type: 'text', required: true } },
    } as unknown as TablesDeclaration[string]
    const { statements } = run(
      'postgres',
      {
        notNulls: new Map([
          ['desk', new Map([['title', 'desk_title_not_null1']])],
        ]),
      },
      '',
      one
    )
    assert.equal(
      statements[1],
      guarded('desk_title_not_null1', 'dashboard_title_not_null')
    )
  })

  test('names are matched per table, so a clashing name on another table is not used', () => {
    // a_b(c) and a(b_c) both name their constraint a_b_c_not_null.
    const col = {
      columns: { bC: { type: 'text', required: true } },
    } as unknown as TablesDeclaration[string]
    const { statements } = tableRenameStatements({
      dialect: 'postgres',
      rename: { from: 'a', to: 'x' },
      declaration: col,
      desiredSql: '',
      existing: {
        indexes: new Set(),
        triggers: new Set(),
        foreignKeys: new Set(),
        notNulls: new Map([['a_b', new Map([['c', 'a_b_c_not_null']])]]),
      },
      quote: (n) => `"${n}"`,
      qualify: (t) => `"${t}"`,
      qualifyObject: (n) => `"${n}"`,
    })
    assert.equal(
      statements[1],
      guarded('a_b_c_not_null', 'x_b_c_not_null', '"x"')
    )
    assert.ok(statements[1]!.includes(`conrelid = '"x"'::regclass`))
  })

  test('names with quotes are escaped, and the table is schema-qualified', () => {
    const { statements } = tableRenameStatements({
      dialect: 'postgres',
      rename: { from: "d'k", to: 'dashboard' },
      declaration: {
        columns: { id: { type: 'integer', required: true } },
      } as unknown as TablesDeclaration[string],
      desiredSql: '',
      existing: {
        indexes: new Set(),
        triggers: new Set(),
        foreignKeys: new Set(),
        notNulls: new Map(),
      },
      quote: (n) => `"${n.replace(/"/g, '""')}"`,
      qualify: (t) => `"s"."${t}"`,
      qualifyObject: (n) => `"s"."${n}"`,
    })
    assert.equal(
      statements[1],
      `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"s"."dashboard"'::regclass AND conname = 'd''k_id_not_null' AND contype = 'n') THEN ALTER TABLE "s"."dashboard" RENAME CONSTRAINT "d'k_id_not_null" TO "dashboard_id_not_null"; END IF; END $$;`
    )
  })

  test('mysql and sqlite write nothing for NOT NULL constraints', () => {
    const required = {
      columns: { id: { type: 'integer', primaryKey: true, required: true } },
    } as unknown as TablesDeclaration[string]
    for (const dialect of ['mysql', 'sqlite'] as const) {
      const { statements } = run(
        dialect,
        {
          notNulls: new Map([['desk', new Map([['id', 'desk_id_not_null']])]]),
        },
        '',
        required
      )
      assert.equal(statements.length, 1, dialect)
    }
  })
})
