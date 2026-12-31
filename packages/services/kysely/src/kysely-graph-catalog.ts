import type { GraphEdge, GraphPage, GraphRelationKey } from '@pikku/core/graph'
import { sql, type Kysely } from 'kysely'
import type { KyselyPikkuDB } from './kysely-tables.js'

const namespaceColumns = [
  'graph',
  'scope',
  'relation',
  'fromType',
  'toType',
] as const

/** `(columns) > (values)`, which an index in that order can seek to. */
export const rowAfter = (columns: readonly string[], values: string[]) =>
  sql<boolean>`(${sql.join(columns.map((column) => sql.ref(column)))}) > (${sql.join(values)})`

/**
 * Every relation and scope with a row. Each is one seek into the primary key,
 * so a page costs the same however many edges a relation has. `distinct` would
 * read all of them.
 */
export const listRelations = async (
  db: Kysely<KyselyPikkuDB>,
  table: 'pikkuGraphEdges' | 'pikkuGraphHistory',
  { after, limit }: GraphPage<GraphRelationKey>
): Promise<GraphRelationKey[]> => {
  // Marked, or SerializePlugin would read a scope named "true" as a boolean.
  const marked = (column: (typeof namespaceColumns)[number]) =>
    sql<string>`'=' || ${sql.ref(column)}`
  const found: GraphRelationKey[] = []
  let last = after
  while (found.length < limit) {
    let next = db
      .selectFrom(table)
      .select([
        marked('graph').as('graph'),
        marked('scope').as('scope'),
        marked('relation').as('relation'),
        marked('fromType').as('fromType'),
        marked('toType').as('toType'),
      ])
      .limit(1)
    // Qualified, as a bare name would order by the marked value.
    for (const column of namespaceColumns) {
      next = next.orderBy(sql.ref(`${table}.${column}`))
    }
    if (last) {
      next = next.where(
        rowAfter(namespaceColumns, [
          last.graph,
          last.scope,
          last.relation,
          last.from,
          last.to,
        ])
      )
    }
    const row = await next.executeTakeFirst()
    if (!row) break
    last = {
      graph: row.graph.slice(1),
      scope: row.scope.slice(1),
      relation: row.relation.slice(1),
      from: row.fromType.slice(1),
      to: row.toType.slice(1),
    }
    found.push(last)
  }
  return found
}

export const edgeAfter = (
  columns: readonly [source: string, target: string],
  { from, to }: GraphEdge
) => rowAfter(columns, [JSON.stringify(from), JSON.stringify(to)])
