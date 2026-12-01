import { z } from 'zod'
import { pikkuFunc, pikkuSessionlessFunc } from '#pikku/function'
import { pikkuAuth } from '#pikku/auth'
import { ProjectGone, ProjectLocked, ProjectNotFound } from '../errors.js'

export const GetProjectOutput = z.object({
  key: z.string(),
  name: z.string(),
  email: z.string(),
  createdAt: z.string(),
  owners: z.array(z.object({ id: z.string(), email: z.string() })),
})

export const GetProjectInput = z.object({ key: z.string() })

export const getProject = pikkuSessionlessFunc({
  input: GetProjectInput,
  output: GetProjectOutput,
  errors: [ProjectLocked],
  expose: true,
  auth: false,
  func: async (_services, { key }) => {
    if (key === 'missing') throw new ProjectNotFound('No project ' + key)
    return {
      key,
      name: 'Project',
      email: 'owner@example.com',
      createdAt: new Date(0).toISOString(),
      owners: [],
    }
  },
})

export const ListProjectsOutput = z.object({
  rows: z.array(z.object({ key: z.string(), name: z.string() })),
  total: z.number(),
})

export const listProjects = pikkuSessionlessFunc({
  output: ListProjectsOutput,
  expose: true,
  auth: false,
  func: async () => ({ rows: [], total: 0 }),
})

export const ListSourcesOutput = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      source: z.string(),
      pinned: z.boolean(),
      size: z.number(),
    })
  ),
  total: z.number(),
})

/** Real data an app filters on: `source` is an enum kept as a plain string. */
export const listSources = pikkuSessionlessFunc({
  output: ListSourcesOutput,
  expose: true,
  auth: false,
  func: async () => ({
    items: [
      { id: 'a1', source: 'local', pinned: true, size: 3 },
      { id: 'b2', source: 'local', pinned: false, size: 7 },
    ],
    total: 2,
  }),
})

export const PingOutput = z.object({ real: z.boolean() })

/** Answers for real; a frame situation that does not name it never changes that. */
export const ping = pikkuSessionlessFunc({
  output: PingOutput,
  expose: true,
  auth: false,
  func: async () => ({ real: true }),
})

export const ProjectStatsOutput = z.object({
  open: z.number(),
  label: z.string(),
})

/** Declared, never implemented: a frame call answers it from the generator. */
export const projectStats = pikkuSessionlessFunc({
  output: ProjectStatsOutput,
  expose: true,
  auth: false,
  mock: true,
})

/** No output schema, so the /mock catalog skips it. */
export const touch = pikkuSessionlessFunc({
  expose: true,
  auth: false,
  func: async () => {},
})

export const SecretOutput = z.object({ secret: z.string() })

const isAdmin = pikkuAuth(async (_services, _session) => false)

/** Needs a session and a permission: unframed it is a 401, a frame answers it without either. */
export const secretNote = pikkuFunc({
  input: GetProjectInput,
  output: SecretOutput,
  expose: true,
  permissions: { admin: isAdmin },
  func: async () => ({ secret: 'real' }),
})

const orThrow = <T>(value: T | undefined, make: () => Error): T => {
  if (value === undefined) throw make()
  return value
}

export const LookupOutput = z.object({ key: z.string() })

/** The error is made inside an arrow passed to a helper. */
export const lookupProject = pikkuSessionlessFunc({
  input: GetProjectInput,
  output: LookupOutput,
  expose: true,
  auth: false,
  func: async (_services, { key }) =>
    orThrow(key === 'gone' ? undefined : { key }, () => new ProjectGone()),
})

export const CardOutput = z.object({
  key: z.string(),
  name: z.string(),
  email: z.string(),
})

/** Reached through `GET /projects/:key/card`: the path param is its input. */
export const projectCard = pikkuSessionlessFunc({
  input: GetProjectInput,
  output: CardOutput,
  errors: [ProjectLocked],
  expose: true,
  auth: false,
  func: async (_services, { key }) => ({
    key,
    name: 'Real card',
    email: 'real@example.com',
  }),
})

/** Wired to a route, never exposed on `/rpc`: a framed call to its route runs for real. */
export const internalNote = pikkuSessionlessFunc({
  output: PingOutput,
  expose: false,
  auth: false,
  func: async () => ({ real: true }),
})

/** A route that is not JSON: a framed call runs for real. */
export const exportProjects = pikkuSessionlessFunc({
  output: z.string(),
  expose: true,
  auth: false,
  func: async () => 'key,name\nacme,Acme',
})
