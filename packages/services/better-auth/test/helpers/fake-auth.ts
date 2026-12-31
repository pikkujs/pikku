/**
 * An in-memory stand-in for better-auth's `$context`: an adapter over plain
 * arrays, enough of `internalAdapter`, and the plugin list. Operators: eq, in,
 * not_in, lt.
 */
type Row = Record<string, any>
type Clause = { field: string; operator?: string; value: any }

const matches = (row: Row, where: Clause[] = []) =>
  where.every(({ field, operator = 'eq', value }) => {
    const v = row[field]
    switch (operator) {
      case 'eq':
        return value === null ? v == null : v === value
      case 'in':
        return (value as any[]).includes(v)
      case 'not_in':
        return !(value as any[]).includes(v)
      case 'lt':
        return v < value
      default:
        throw new Error(`unsupported operator ${operator}`)
    }
  })

export const fakeAuth = (
  tables: Record<string, Row[]>,
  {
    plugins = [],
    pluginOptions = {},
    api = {},
    secret = 'test-secret',
  }: {
    plugins?: string[]
    pluginOptions?: Record<string, any>
    api?: Record<string, (...args: any[]) => any>
    secret?: string
  } = {}
) => {
  let nextId = 1
  const table = (model: string) => (tables[model] ??= [])
  const adapter = {
    findOne: async ({ model, where }: any) =>
      table(model).find((row) => matches(row, where)) ?? null,
    findMany: async ({ model, where, limit, offset = 0, sortBy }: any) => {
      const rows = table(model).filter((row) => matches(row, where))
      if (sortBy) {
        const sign = sortBy.direction === 'desc' ? -1 : 1
        rows.sort((a, b) =>
          a[sortBy.field] < b[sortBy.field]
            ? -sign
            : a[sortBy.field] > b[sortBy.field]
              ? sign
              : 0
        )
      }
      return rows.slice(offset, offset + (limit ?? Infinity))
    },
    count: async ({ model, where }: any) =>
      table(model).filter((row) => matches(row, where)).length,
    create: async ({ model, data }: any) => {
      const row = { id: `id-${nextId++}`, ...data }
      table(model).push(row)
      return row
    },
    update: async ({ model, where, update }: any) => {
      const row = table(model).find((r) => matches(r, where))
      if (row) Object.assign(row, update)
      return row ?? null
    },
    updateMany: async ({ model, where, update }: any) => {
      const rows = table(model).filter((r) => matches(r, where))
      rows.forEach((r) => Object.assign(r, update))
      return rows.length
    },
    delete: async ({ model, where }: any) => {
      const i = table(model).findIndex((r) => matches(r, where))
      if (i >= 0) table(model).splice(i, 1)
    },
    deleteMany: async ({ model, where }: any) => {
      const keep = table(model).filter((r) => !matches(r, where))
      const removed = table(model).length - keep.length
      tables[model] = keep
      return removed
    },
  }
  const internalAdapter = {
    findUserById: async (id: string) =>
      table('user').find((u) => u.id === id) ?? null,
    findUserByEmail: async (email: string) => {
      const user = table('user').find((u) => u.email === email)
      return user ? { user } : null
    },
    updateUser: async (id: string, data: Row) => {
      const user = table('user').find((u) => u.id === id)
      if (user) Object.assign(user, data)
      return user
    },
    createUser: async (data: Row) => {
      const user = { id: `user-${nextId++}`, ...data }
      table('user').push(user)
      return user
    },
    deleteUser: async (id: string) => {
      tables.user = table('user').filter((u) => u.id !== id)
    },
    listSessions: async (userId: string) =>
      table('session').filter((s) => s.userId === userId),
    deleteSession: async (token: string) => {
      tables.session = table('session').filter((s) => s.token !== token)
    },
    createSession: async (userId: string) => {
      const session = { id: `s-${nextId++}`, userId, token: `tok-${nextId++}` }
      table('session').push(session)
      return session
    },
  }
  const context = {
    adapter,
    internalAdapter,
    secret,
    options: {
      plugins: plugins.map((id) => ({ id, options: pluginOptions[id] })),
      user: { additionalFields: {} },
    },
    tables: { user: { fields: {} } },
  }
  return {
    tables,
    context,
    auth: (async () => ({
      $context: Promise.resolve(context),
      api,
    })) as any,
  }
}
