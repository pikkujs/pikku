import { betterAuth } from 'better-auth'
import { organization } from 'better-auth/plugins'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { getAuthTables } from 'better-auth/db'

/**
 * A real `betterAuth()` on the memory adapter with the organization plugin, so
 * the schema is the plugin's own: a model the plugin does not declare (the team
 * tables with teams off) fails here the way it does in an app.
 */
export const realAuth = async ({
  teams,
  org = {},
  extra = {},
}: {
  teams: boolean
  org?: Record<string, any>
  extra?: Record<string, any>
}) => {
  const options: any = {
    ...extra,
    secret: 'test-secret-0123456789-0123456789-0123',
    baseURL: 'http://localhost',
    emailAndPassword: { enabled: true },
    plugins: [organization({ teams: { enabled: teams }, ...org })],
  }
  const db: Record<string, any[]> = {}
  for (const table of Object.values(getAuthTables(options))) {
    db[(table as any).modelName] = []
  }
  options.database = memoryAdapter(db)
  const auth: any = betterAuth(options)
  const ctx = await auth.$context
  const makeUser = (name: string) =>
    ctx.internalAdapter.createUser({
      email: `${name}@x.example`,
      name,
      emailVerified: true,
    })
  return {
    auth: (async () => auth) as any,
    authInstance: auth,
    ctx,
    db,
    makeUser,
  }
}
