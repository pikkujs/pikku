/**
 * Schema-generation parity cases: TypeScript sources whose function contracts
 * both inspector engines (Go `pikku-inspect`, Rust `pikku-inspect-rs`) must turn
 * into the same typesMap and the same JSON schemas, byte for byte.
 *
 * To add a case, append a `c(group, name, mainSource, options?)` call. The
 * source is `src/main.ts`; `pikkuFunc` and `pikkuWebhookReceive` (see HELPER) are
 * imported for it. Every export that calls one of them is a function contract
 * named after its export: `f` makes `FInput` and `FOutput`. The input is
 * inferred from the handler's `data` parameter and the output from what it
 * returns, unless the call declares `pikkuFunc<In, Out>`.
 *
 * Fixtures are synthetic. Do not paste a client's types here.
 */

export interface Case {
  group: string
  name: string
  /** Files by project-relative path. `src/main.ts` is the case's source. */
  files: Record<string, string>
  /** node_modules packages: package name -> files (relative to the package). */
  packages?: Record<string, Record<string, string>>
  /** schemaConfig overrides (`schemasFromTypes`, `schema`). */
  schemaConfig?: {
    schemasFromTypes?: string[]
    schema?: Record<string, unknown>
  }
  /**
   * Keep the source's types non-exported. By default `c` exports every top-level
   * `type` and `interface`, because an unexported named contract type is a
   * PKU463 by design (the schema program cannot import it).
   */
  local?: boolean
  /**
   * The case declares schemas with zod (`input: z.object(...)`, `output: ...`).
   * The project gets the repo's zod in node_modules and a `pikkuFunc` that takes
   * `input`/`output` zod schemas next to its inferred types.
   */
  zod?: boolean
  /** Both engines must agree on schema diagnostics, and there must be some (e.g. an unexported or default-exported contract type). */
  expectDiagnostics?: boolean
  /** Substrings the schemas JSON must contain, so two engines agreeing on nothing is not a pass. */
  mustContain?: string[]
  /**
   * A documented, intentional difference. The case then asserts the engines
   * DIFFER (so the entry goes stale loudly once they converge); the reason
   * says why the difference is accepted.
   */
  allowDifference?: { reason: string }
}

export const HELPER = `export const pikkuFunc = <In, Out>(config: {
  func: (services: any, data: In) => Promise<Out>
}) => config

export const pikkuWebhookReceive = <Out>(config: {
  func: (services: any, data: any) => Promise<Out>
}) => config
`

export const TSCONFIG = JSON.stringify(
  {
    compilerOptions: {
      target: 'ES2022',
      lib: ['ES2022'],
      module: 'Node16',
      moduleResolution: 'Node16',
      strict: true,
      noEmit: true,
      skipLibCheck: true,
    },
    include: ['src'],
  },
  null,
  2
)

/** HELPER for a zod case: `pikkuFunc` also takes a zod `input` and `output`. */
export const ZOD_HELPER = `import type { ZodType } from 'zod'

export const pikkuFunc = <In = any, Out = any>(config: {
  input?: ZodType<In>
  output?: ZodType<Out>
  func: (services: any, data: In) => Promise<Out>
}) => config

export const pikkuWebhookReceive = <Out>(config: {
  func: (services: any, data: any) => Promise<Out>
}) => config
`

const IMPORT = "import { pikkuFunc, pikkuWebhookReceive } from './helper.js'\n"

export const cases: Case[] = []

const c = (
  group: string,
  name: string,
  main: string,
  options: Partial<Omit<Case, 'group' | 'name' | 'files'>> & {
    extra?: Record<string, string>
  } = {}
) => {
  const { extra, ...rest } = options
  const source = options.local
    ? main
    : main.replace(/^(type|interface) /gm, 'export $1 ')
  cases.push({
    group,
    name,
    files: {
      ...extra,
      'src/helper.ts': options.zod ? ZOD_HELPER : HELPER,
      'src/main.ts': IMPORT + source,
    },
    ...rest,
  })
}

const EVENT_TYPE = `export type Event = {
  id: string
  type: string
  data: { object: Record<string, unknown> & { metadata?: Record<string, unknown> | null } }
}
`

// ---------------------------------------------------------------------------
// 1. A named type inside an INFERRED output. The regression: the engines logged
//    PKU456 "unknown node <nil>" and never generated the schema, because a
//    named type reachable only through an object literal was not imported into
//    the schema program.
// ---------------------------------------------------------------------------

const BUG = 'inferred-named'

c(
  BUG,
  'alias in an array in an object literal (same file)',
  `export type X = { x: string }
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: X = { x: data.a }
    return { events: [{ name: 'n', data: x }] }
  },
})
`,
  { mustContain: ['"#/definitions/X"'] }
)

c(
  BUG,
  'interface in an object literal (same file)',
  `export interface X { x: string }
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: X = { x: data.a }
    return { item: x }
  },
})
`,
  { mustContain: ['"#/definitions/X"'] }
)

c(
  BUG,
  'non-exported alias in an object literal',
  `type X = { x: string }
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: X = { x: data.a }
    return { item: x }
  },
})
`,
  { local: true, expectDiagnostics: true }
)

c(
  BUG,
  'imported alias (import { type X })',
  `import { type X } from './types.js'
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: X = { x: data.a }
    return { item: x }
  },
})
`,
  {
    extra: { 'src/types.ts': 'export type X = { x: string }\n' },
    mustContain: ['"#/definitions/X"'],
  }
)

c(
  BUG,
  'imported alias (import type { X })',
  `import type { X } from './types.js'
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: X = { x: data.a }
    return { items: [x] }
  },
})
`,
  { extra: { 'src/types.ts': 'export type X = { x: string }\n' } }
)

c(
  BUG,
  'imported interface',
  `import { X } from './types.js'
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: X = { x: data.a }
    return { item: x }
  },
})
`,
  { extra: { 'src/types.ts': 'export interface X { x: string }\n' } }
)

c(
  BUG,
  'alias re-exported by name through a barrel',
  `import { X } from './barrel.js'
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: X = { x: data.a }
    return { item: x }
  },
})
`,
  {
    extra: {
      'src/types.ts': 'export type X = { x: string }\n',
      'src/barrel.ts': "export { X } from './types.js'\n",
    },
  }
)

c(
  BUG,
  'aliases re-exported with export *',
  `import { X, Y } from './barrel.js'
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: X = { x: data.a }
    const y: Y = { y: 1 }
    return { item: x, other: y }
  },
})
`,
  {
    extra: {
      'src/types.ts':
        'export type X = { x: string }\nexport type Y = { y: number }\n',
      'src/barrel.ts': "export * from './types.js'\n",
    },
  }
)

c(
  BUG,
  'alias imported under another name',
  `import { type X as Renamed } from './types.js'
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: Renamed = { x: data.a }
    return { item: x }
  },
})
`,
  { extra: { 'src/types.ts': 'export type X = { x: string }\n' } }
)

c(
  BUG,
  'default-exported interface',
  `import X from './types.js'
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: X = { x: data.a }
    return { item: x }
  },
})
`,
  {
    extra: { 'src/types.ts': 'export default interface X { x: string }\n' },
    expectDiagnostics: true,
  }
)

c(
  BUG,
  'default-exported alias (export default Thing)',
  `import Thing from './types.js'
export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const x: Thing = { x: data.a }
    return { item: x }
  },
})
`,
  {
    extra: {
      'src/types.ts': 'type Thing = { x: string }\nexport default Thing\n',
    },
    expectDiagnostics: true,
  }
)

c(
  BUG,
  'the shape of a webhook receiver (Record & optional metadata, array in object)',
  `import { type Event } from './event.js'
export const receive = pikkuWebhookReceive({
  func: async (_s, data: { body: unknown }) => {
    const event = data.body as Event
    return { events: [{ name: event.type, id: event.id, data: event }] }
  },
})
`,
  {
    extra: { 'src/event.ts': EVENT_TYPE },
    mustContain: ['"#/definitions/Event"', 'metadata'],
  }
)

c(
  BUG,
  'the same shape from a function with a named input',
  `import { type Event } from './event.js'
export type Envelope = { body: unknown; headers: Record<string, string> }
export const receive = pikkuFunc({
  func: async (_s, data: Envelope) => {
    const event = data.body as Event
    return { events: [{ name: event.type, id: event.id, data: event }] }
  },
})
`,
  { extra: { 'src/event.ts': EVENT_TYPE } }
)

c(
  BUG,
  'Record<string, unknown> & { metadata? } in an array in an object, anonymous',
  `export const f = pikkuFunc({
  func: async (_s, data: { a: string }) => {
    const rec = {} as Record<string, unknown> & { metadata?: Record<string, unknown> | null }
    return { events: [{ id: data.a, data: rec }] }
  },
})
`
)

c(
  BUG,
  'named type two object literals deep',
  `type Leaf = { v: number }
export const f = pikkuFunc({
  func: async (_s, _d: { a: string }) => {
    const leaf: Leaf = { v: 1 }
    return { outer: { inner: { leaf } } }
  },
})
`
)

c(
  BUG,
  'named type reached only through an inferred array of object literals',
  `type Row = { id: string }
export const f = pikkuFunc({
  func: async (_s, _d: { a: string }) => {
    const row: Row = { id: 'a' }
    return [{ row }, { row }]
  },
})
`
)

c(
  BUG,
  'several named types, one used twice',
  `type A = { a: string }
type B = { b: number }
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const a: A = { a: 'x' }
    const b: B = { b: 1 }
    return { first: a, second: a, third: b, list: [a, b] }
  },
})
`
)

c(
  BUG,
  'the returned value itself is a named type',
  `export type Out = { id: string; tags: string[] }
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }): Promise<Out> => ({ id: 'a', tags: [] }),
})
`,
  { mustContain: ['"Out"'] }
)

c(
  BUG,
  'an inferred array of a named type',
  `export type Out = { id: string }
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const rows: Out[] = []
    return rows
  },
})
`,
  { mustContain: ['"type":"array"', '"#/definitions/Out"'] }
)

c(
  BUG,
  'an inferred array of a named type that is not called Out',
  `export type Row = { id: string }
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const rows: Row[] = []
    return rows
  },
})
`,
  { mustContain: ['"type":"array"', '"#/definitions/Row"'] }
)

c(
  BUG,
  'an inferred array of a type named In, Name or Key',
  `export type In = { id: string }
export type Name = { first: string }
export type Key = { k: string }
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const rows: In[] = []
    return rows
  },
})
export const g = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const rows: Name[] = []
    return { rows, keys: [] as Key[] }
  },
})
`,
  {
    mustContain: [
      '"#/definitions/In"',
      '"#/definitions/Name"',
      '"#/definitions/Key"',
    ],
  }
)

c(
  BUG,
  'a ternary whose branches differ only by key (the other branch is key?: undefined)',
  `export const f = pikkuFunc({
  func: async (_s, d: { q: boolean }) =>
    d.q ? { kind: 'a' as const, a: 1 } : { kind: 'b' as const, b: 'x' },
})
`,
  { mustContain: ['"kind"'] }
)

c(
  BUG,
  'a named type through a spread in the returned literal',
  `type Base = { id: string }
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const base: Base = { id: 'a' }
    return { ...base, extra: [base] }
  },
})
`
)

c(
  BUG,
  'a ternary returning two literals, one holding a named type',
  `type N = { n: number }
export const f = pikkuFunc({
  func: async (_s, d: { q: boolean }) => {
    const n: N = { n: 1 }
    return d.q ? { ok: true as const, n } : { ok: false as const, reason: 'no' }
  },
})
`,
  { mustContain: ['"#/definitions/N"', '"const":false'] }
)

c(
  BUG,
  'a named type inside a Record inside an inferred literal',
  `type Cell = { v: string }
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const grid: Record<string, Cell[]> = {}
    return { grid }
  },
})
`
)

// ---------------------------------------------------------------------------
// 2. Declared generics and named inputs
// ---------------------------------------------------------------------------

const DECL = 'declared'

c(
  DECL,
  'named alias in and out',
  `type In = { id: string }
type Out = { ok: boolean }
export const f = pikkuFunc<In, Out>({ func: async () => ({ ok: true }) })
`
)

c(
  DECL,
  'named interface in and out (imported)',
  `import type { In, Out } from './types.js'
export const f = pikkuFunc<In, Out>({ func: async () => ({ ok: true }) })
`,
  {
    extra: {
      'src/types.ts':
        'export interface In { id: string }\nexport interface Out { ok: boolean }\n',
    },
  }
)

c(
  DECL,
  'anonymous object holding a named alias',
  `type Item = { id: string }
export const f = pikkuFunc<{ item: Item }, { items: Item[]; total: number }>({
  func: async () => ({ items: [], total: 0 }),
})
`
)

c(
  DECL,
  'declared output wider than what the handler returns',
  `type Out = { id: string; note?: string }
export const f = pikkuFunc<{ a: string }, Out>({
  func: async () => ({ id: 'a' }),
})
`
)

c(
  DECL,
  'declared void output',
  `type In = { id: string }
export const f = pikkuFunc<In, void>({ func: async () => {} })
`
)

c(
  DECL,
  'declared re-exported alias',
  `import { In } from './barrel.js'
export const f = pikkuFunc<In, In>({ func: async (_s, d) => d })
`,
  {
    extra: {
      'src/types.ts': 'export type In = { id: string }\n',
      'src/barrel.ts': "export { In } from './types.js'\n",
    },
  }
)

c(
  DECL,
  'declared default-exported interface',
  `import In from './types.js'
export const f = pikkuFunc<In, In>({ func: async (_s, d) => d })
`,
  {
    extra: { 'src/types.ts': 'export default interface In { id: string }\n' },
    expectDiagnostics: true,
  }
)

c(
  DECL,
  'inferred input and inferred output together',
  `type In = { id: string }
type Out = { ok: boolean }
export const f = pikkuFunc({
  func: async (_s, data: In) => {
    const out: Out = { ok: data.id.length > 0 }
    return out
  },
})
`
)

c(
  DECL,
  'two functions sharing named types',
  `type Shared = { id: string }
export const a = pikkuFunc<Shared, Shared>({ func: async (_s, d) => d })
export const b = pikkuFunc({
  func: async (_s, d: Shared) => ({ copy: d, again: [d] }),
})
`
)

c(
  DECL,
  'a declared union output',
  `type A = { kind: 'a'; a: string }
type B = { kind: 'b'; b: number }
export const f = pikkuFunc<{ q: string }, A | B>({
  func: async () => ({ kind: 'a', a: 'x' }),
})
`
)

// ---------------------------------------------------------------------------
// 3. Generics and instantiated generics
// ---------------------------------------------------------------------------

const GEN = 'generics'

c(
  GEN,
  'Box<string> declared',
  `type Box<T> = { value: T }
export const f = pikkuFunc<{ q: string }, Box<string>>({
  func: async () => ({ value: 'x' }),
})
`
)

c(
  GEN,
  'Box<Named> inferred',
  `type Box<T> = { value: T }
type Named = { id: string }
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const b: Box<Named> = { value: { id: 'a' } }
    return b
  },
})
`
)

c(
  GEN,
  'nested Box<Box<number>>',
  `type Box<T> = { value: T }
export const f = pikkuFunc<{ q: string }, Box<Box<number>>>({
  func: async () => ({ value: { value: 1 } }),
})
`
)

c(
  GEN,
  'two instantiations of one generic in one output',
  `type Box<T> = { value: T }
export const f = pikkuFunc<{ q: string }, { s: Box<string>; n: Box<number> }>({
  func: async () => ({ s: { value: 'x' }, n: { value: 1 } }),
})
`
)

c(
  GEN,
  'generic with a default and a constraint',
  `type Page<T extends { id: string } = { id: string }> = { rows: T[]; next: string | null }
type User = { id: string; name: string }
export const f = pikkuFunc<{ q: string }, { users: Page<User>; plain: Page }>({
  func: async () => ({ users: { rows: [], next: null }, plain: { rows: [], next: null } }),
})
`
)

c(
  GEN,
  'generic interface with a default parameter',
  `interface Result<T, E = string> { ok: boolean; value?: T; error?: E }
export const f = pikkuFunc<{ q: string }, Result<number>>({
  func: async () => ({ ok: true, value: 1 }),
})
`
)

c(
  GEN,
  'generic alias with a union body',
  `type Maybe<T> = T | null
type Item = { id: string }
export const f = pikkuFunc<{ q: string }, { item: Maybe<Item>; label: Maybe<string> }>({
  func: async () => ({ item: null, label: null }),
})
`
)

c(
  GEN,
  'inferred output from a generic call',
  `declare function load<T>(id: string): Promise<{ data: T; at: string }>
type Doc = { title: string }
export const f = pikkuFunc({
  func: async (_s, d: { id: string }) => {
    return await load<Doc>(d.id)
  },
})
`
)

c(
  GEN,
  'generic with a keyof constraint',
  `type Pluck<T, K extends keyof T> = { [P in K]: T[P] }
type User = { id: string; name: string; age: number }
export const f = pikkuFunc<{ q: string }, Pluck<User, 'id' | 'name'>>({
  func: async () => ({ id: 'a', name: 'b' }),
})
`
)

// ---------------------------------------------------------------------------
// 4. Unions, intersections, enums, literals
// ---------------------------------------------------------------------------

const UNI = 'unions'

c(
  UNI,
  'discriminated union of named members',
  `type Circle = { kind: 'circle'; radius: number }
type Square = { kind: 'square'; side: number }
type Shape = Circle | Square
export const f = pikkuFunc<{ shape: Shape }, { area: number }>({
  func: async () => ({ area: 0 }),
})
`
)

c(
  UNI,
  'discriminated union inside an inferred output',
  `type Ok = { status: 'ok'; value: number }
type Err = { status: 'error'; message: string }
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const r: Ok | Err = { status: 'ok', value: 1 }
    return { result: r }
  },
})
`
)

c(
  UNI,
  'string literal union',
  `type Level = 'low' | 'medium' | 'high'
export const f = pikkuFunc<{ level: Level }, { level: Level }>({
  func: async (_s, d) => d,
})
`
)

c(
  UNI,
  'numeric literal union',
  `type Port = 80 | 443 | 8080
export const f = pikkuFunc<{ port: Port }, { port: Port }>({ func: async (_s, d) => d })
`
)

c(
  UNI,
  'string enum',
  `export enum Color { Red = 'red', Green = 'green' }
export const f = pikkuFunc<{ color: Color }, { color: Color }>({ func: async (_s, d) => d })
`
)

c(
  UNI,
  'numeric enum',
  `export enum Level { Low, Mid, High }
export const f = pikkuFunc<{ level: Level }, { level: Level }>({ func: async (_s, d) => d })
`
)

c(
  UNI,
  'enum member as a type',
  `export enum Color { Red = 'red', Green = 'green' }
export const f = pikkuFunc<{ c: Color.Red }, { c: Color.Green }>({ func: async () => ({ c: Color.Green }) })
`,
  { mustContain: ['"const":"red"', '"const":"green"'] }
)

c(
  UNI,
  'two members of an enum, not the whole enum',
  `export enum Color { Red = 'red', Green = 'green', Blue = 'blue' }
export const f = pikkuFunc<{ c: Color.Red | Color.Green }, { list: Color.Blue[] }>({
  func: async () => ({ list: [] }),
})
`,
  { mustContain: ['"red"', '"green"', '"blue"'] }
)

c(
  UNI,
  'as-const object and its value union',
  `const Roles = { admin: 'admin', user: 'user' } as const
type Role = (typeof Roles)[keyof typeof Roles]
export const f = pikkuFunc<{ role: Role }, { roles: Role[] }>({ func: async () => ({ roles: [] }) })
`
)

c(
  UNI,
  'template literal types',
  `type Id = \`user_\${string}\`
type Mixed = \`\${'a' | 'b'}-\${number}\`
export const f = pikkuFunc<{ id: Id; mixed: Mixed }, { id: Id }>({ func: async (_s, d) => ({ id: d.id }) })
`
)

c(
  UNI,
  'intersection of two aliases',
  `type A = { a: string }
type B = { b: number }
export const f = pikkuFunc<{ ab: A & B }, A & B>({ func: async (_s, d) => d.ab })
`
)

c(
  UNI,
  'intersection of an interface and an inline literal',
  `interface Base { id: string }
export const f = pikkuFunc<Base & { extra: boolean }, Base & { more?: number }>({
  func: async () => ({ id: 'a' }),
})
`
)

c(
  UNI,
  'named type with null and undefined',
  `type X = { x: string }
export const f = pikkuFunc<{ a: X | null }, { b?: X | undefined; c: X | null | undefined }>({
  func: async () => ({ c: null }),
})
`
)

c(
  UNI,
  'primitives and a named object in a union',
  `type X = { x: string }
export const f = pikkuFunc<{ v: string | number | X }, { v: boolean | X[] }>({
  func: async () => ({ v: true }),
})
`
)

c(
  UNI,
  'union at the top level of an inferred output',
  `type A = { a: string }
type B = { b: number }
export const f = pikkuFunc({
  func: async (_s, d: { pick: boolean }) => {
    const a: A = { a: 'x' }
    const b: B = { b: 1 }
    return d.pick ? a : b
  },
})
`
)

// ---------------------------------------------------------------------------
// 5. Optional, nullable, readonly, index signatures, utility and mapped types
// ---------------------------------------------------------------------------

const MOD = 'modifiers'

c(
  MOD,
  'optional, nullable and readonly properties',
  `type X = {
  required: string
  optional?: string
  nullable: string | null
  readonly frozen: number
  readonly list: readonly string[]
}
export const f = pikkuFunc<X, X>({ func: async (_s, d) => d })
`
)

c(
  MOD,
  'index signatures',
  `type Dict = { [key: string]: number }
type Mixed = { id: string; [key: string]: string }
export const f = pikkuFunc<{ d: Dict; m: Mixed }, Dict>({ func: async () => ({}) })
`
)

c(
  MOD,
  'Record of a named type and of a literal key union',
  `type Item = { id: string }
export const f = pikkuFunc<{ q: string }, { byId: Record<string, Item>; byKind: Record<'a' | 'b', number> }>({
  func: async () => ({ byId: {}, byKind: { a: 1, b: 2 } }),
})
`
)

c(
  MOD,
  'Partial, Required, Pick, Omit',
  `type User = { id: string; name: string; age?: number; email: string | null }
export const f = pikkuFunc<
  { patch: Partial<User>; full: Required<User> },
  { slim: Pick<User, 'id' | 'name'>; rest: Omit<User, 'id'> }
>({ func: async () => ({ slim: { id: 'a', name: 'b' }, rest: { name: 'b', email: null } }) })
`
)

c(
  MOD,
  'Exclude, Extract, NonNullable',
  `type Kind = 'a' | 'b' | 'c' | null
export const f = pikkuFunc<
  { kind: Exclude<Kind, 'a'>; only: Extract<Kind, 'a' | 'b'> },
  { present: NonNullable<Kind> }
>({ func: async () => ({ present: 'a' }) })
`
)

c(
  MOD,
  'mapped types',
  `type User = { id: string; name: string }
type Flags<T> = { [K in keyof T]: boolean }
export const f = pikkuFunc<Flags<User>, { flags: Flags<User> }>({
  func: async () => ({ flags: { id: true, name: false } }),
})
`
)

c(
  MOD,
  'mapped type with key remapping',
  `type User = { id: string; name: string }
type Getters<T> = { [K in keyof T as \`get\${Capitalize<K & string>}\`]: T[K] }
export const f = pikkuFunc<{ q: string }, Getters<User>>({
  func: async () => ({ getId: 'a', getName: 'b' }),
})
`,
  { mustContain: ['"getId"', '"getName"'] }
)

c(
  MOD,
  'conditional types',
  `type Unwrap<T> = T extends Array<infer U> ? U : T
type IsString<T> = T extends string ? 'yes' : 'no'
export const f = pikkuFunc<{ a: Unwrap<string[]>; b: Unwrap<number>; c: IsString<'x'> }, { c: IsString<number> }>({
  func: async () => ({ c: 'no' }),
})
`
)

c(
  MOD,
  'keyof and indexed access',
  `type User = { id: string; age: number; tags: string[] }
export const f = pikkuFunc<{ key: keyof User; age: User['age']; tag: User['tags'][number] }, { k: keyof User }>({
  func: async () => ({ k: 'id' }),
})
`,
  { mustContain: ['"enum":["id","age","tags"]'] }
)

c(
  MOD,
  'ReturnType and Awaited of a declared function',
  `declare function make(): Promise<{ id: string; at: number }>
export const f = pikkuFunc<{ q: string }, Awaited<ReturnType<typeof make>>>({
  func: async () => ({ id: 'a', at: 1 }),
})
`
)

c(
  MOD,
  'deeply nested optional objects',
  `type Cfg = { a?: { b?: { c?: { d?: string[] } } } }
export const f = pikkuFunc<Cfg, Cfg>({ func: async (_s, d) => d })
`
)

// ---------------------------------------------------------------------------
// 6. Tuples, arrays and built-ins
// ---------------------------------------------------------------------------

const BUILT = 'builtins'

c(
  BUILT,
  'tuples',
  `type Pair = [string, number]
type Named = [name: string, age: number]
type Opt = [string, number?]
type Rest = [string, ...number[]]
export const f = pikkuFunc<{ p: Pair; n: Named; o: Opt; r: Rest }, { p: Pair }>({
  func: async () => ({ p: ['a', 1] }),
})
`
)

c(
  BUILT,
  'arrays of named types and of arrays',
  `type Item = { id: string }
export const f = pikkuFunc<{ items: Item[]; grid: number[][]; ro: ReadonlyArray<Item> }, { items: Array<Item> }>({
  func: async () => ({ items: [] }),
})
`
)

c(
  BUILT,
  'Date and bigint',
  `export const f = pikkuFunc<{ at: Date; big: bigint }, { at: Date; list: Date[] }>({
  func: async () => ({ at: new Date(), list: [] }),
})
`
)

c(
  BUILT,
  'Map and Set',
  `type Item = { id: string }
export const f = pikkuFunc<{ m: Map<string, Item>; s: Set<string> }, { s: Set<Item> }>({
  func: async () => ({ s: new Set() }),
})
`
)

c(
  BUILT,
  'Uint8Array and ArrayBuffer',
  `export const f = pikkuFunc<{ bytes: Uint8Array }, { buf: ArrayBuffer }>({
  func: async () => ({ buf: new ArrayBuffer(0) }),
})
`
)

c(
  BUILT,
  'inferred Date, bigint and Uint8Array',
  `export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => ({ at: new Date(), big: 1n, bytes: new Uint8Array(1) }),
})
`
)

c(
  BUILT,
  'Promise and function-typed members',
  `export const f = pikkuFunc<{ cb: (x: string) => void }, { later: Promise<string> }>({
  func: async () => ({ later: Promise.resolve('a') }),
})
`
)

c(
  BUILT,
  'object and empty-object members',
  `export const f = pikkuFunc<{ o: object }, { o: {} }>({ func: async () => ({ o: {} }) })
`
)

// ---------------------------------------------------------------------------
// 7. unknown / any / never / void and friends
// ---------------------------------------------------------------------------

const TOP = 'top-types'

c(
  TOP,
  'unknown input and output',
  `export const f = pikkuFunc<unknown, unknown>({ func: async (_s, d) => d })
`
)

c(
  TOP,
  'any input and output',
  `export const f = pikkuFunc<any, any>({ func: async (_s, d) => d })
`
)

c(
  TOP,
  'never output',
  `export const f = pikkuFunc<{ q: string }, never>({ func: async () => { throw new Error('x') } })
`
)

c(
  TOP,
  'void, undefined and null outputs',
  `export const f = pikkuFunc<{ q: string }, void>({ func: async () => {} })
export const g = pikkuFunc<{ q: string }, undefined>({ func: async () => undefined })
export const h = pikkuFunc<void, null>({ func: async () => null })
`
)

c(
  TOP,
  'unknown and any members',
  `export const f = pikkuFunc<{ a: unknown; b: any; c: unknown[]; d: Record<string, unknown> }, { a: unknown; b: any }>({
  func: async (_s, d) => ({ a: d.a, b: d.b }),
})
`
)

c(
  TOP,
  'inferred output that is any',
  `declare const external: any
export const f = pikkuFunc({ func: async (_s, _d: { q: string }) => external })
`
)

c(
  TOP,
  'output cast to unknown, Record<string, unknown> and an anonymous literal',
  `type X = { x: string }
export const a = pikkuFunc({ func: async (_s, _d: { q: string }) => ({ item: {} as X } as unknown) })
export const b = pikkuFunc({ func: async (_s, _d: { q: string }) => ({ item: {} as X } as Record<string, unknown>) })
export const c = pikkuFunc({ func: async (_s, _d: { q: string }) => ({ item: {} as X } as { item: { x: string } }) })
`
)

c(
  TOP,
  'inferred void handlers',
  `export const f = pikkuFunc({ func: async (_s, _d: { q: string }) => {} })
export const g = pikkuFunc({ func: async () => undefined })
`
)

c(
  TOP,
  'inferred null-or-named member',
  `type X = { x: string }
export const f = pikkuFunc({
  func: async (_s, d: { q: boolean }) => {
    const x: X | null = d.q ? { x: 'a' } : null
    return { x }
  },
})
`
)

// ---------------------------------------------------------------------------
// 8. Nested and recursive types
// ---------------------------------------------------------------------------

const REC = 'recursive'

c(
  REC,
  'self-referencing alias (tree)',
  `type Tree = { value: string; children: Tree[] }
export const f = pikkuFunc<Tree, Tree>({ func: async (_s, d) => d })
`
)

c(
  REC,
  'self-referencing interface with an optional parent',
  `interface TreeNode { id: string; parent?: TreeNode; next: TreeNode | null }
export const f = pikkuFunc<{ n: TreeNode }, TreeNode>({ func: async (_s, d) => d.n })
`
)

c(
  REC,
  'mutually recursive aliases',
  `type A = { b?: B; name: string }
type B = { a?: A; size: number }
export const f = pikkuFunc<A, B>({ func: async () => ({ size: 1 }) })
`
)

c(
  REC,
  'recursive union (JSON value)',
  `type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
export const f = pikkuFunc<{ v: Json }, { v: Json }>({ func: async (_s, d) => d })
`
)

c(
  REC,
  'recursive generic',
  `type List<T> = { head: T; tail: List<T> | null }
export const f = pikkuFunc<List<string>, List<number>>({ func: async () => ({ head: 1, tail: null }) })
`
)

c(
  REC,
  'recursive type inside an inferred output',
  `type Tree = { value: string; children: Tree[] }
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const tree: Tree = { value: 'a', children: [] }
    return { tree, flat: [tree] }
  },
})
`
)

c(
  REC,
  'interface inheritance chain',
  `interface A { a: string }
interface B extends A { b: number }
interface C extends B { c: boolean }
export const f = pikkuFunc<C, B>({ func: async () => ({ a: 'x', b: 1 }) })
`
)

c(
  REC,
  'interface extending a generic and an alias',
  `type Base = { id: string }
interface Wrapper<T> { value: T }
interface Both extends Base, Wrapper<number> { extra: string }
export const f = pikkuFunc<Both, Both>({ func: async (_s, d) => d })
`
)

c(
  REC,
  'class instance type',
  `export class Point { constructor(public x: number, public y: number) {} }
export const f = pikkuFunc<{ p: Point }, { p: Point }>({ func: async (_s, d) => d })
`
)

// ---------------------------------------------------------------------------
// 9. Name collisions
// ---------------------------------------------------------------------------

const COL = 'collisions'

const AB_FILES = {
  'src/a.ts': 'export type Item = { a: string }\n',
  'src/b.ts': 'export type Item = { b: number }\n',
}

c(
  COL,
  'two types with the same name in different files, one per function',
  `import type { Item as A } from './a.js'
import type { Item as B } from './b.js'
export const fa = pikkuFunc<{ q: string }, A>({ func: async () => ({ a: 'x' }) })
export const fb = pikkuFunc<{ q: string }, B>({ func: async () => ({ b: 1 }) })
`,
  { extra: AB_FILES }
)

c(
  COL,
  'two types with the same name inside one declared output',
  `import type { Item as A } from './a.js'
import type { Item as B } from './b.js'
export const f = pikkuFunc<{ q: string }, { first: A; second: B }>({
  func: async () => ({ first: { a: 'x' }, second: { b: 1 } }),
})
`,
  { extra: AB_FILES }
)

c(
  COL,
  'two same-named types inside one inferred output',
  `import type { Item as A } from './a.js'
import type { Item as B } from './b.js'
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const first: A = { a: 'x' }
    const second: B = { b: 1 }
    return { first, second }
  },
})
`,
  { extra: AB_FILES }
)

c(
  COL,
  'a type named like a function contract',
  `export type FInput = { shadow: string }
export const f = pikkuFunc<{ real: number }, { ok: boolean }>({ func: async () => ({ ok: true }) })
`
)

c(
  COL,
  'local types shadowing globals',
  `type Date = { year: number }
type Map = { size: number }
export const f = pikkuFunc<{ d: Date }, { m: Map }>({ func: async () => ({ m: { size: 1 } }) })
`
)

c(
  COL,
  'one type as the input of a function and the output of another',
  `type Payload = { a: string }
export const f = pikkuFunc<Payload, { ok: boolean }>({ func: async () => ({ ok: true }) })
export const g = pikkuFunc<{ q: string }, Payload>({ func: async () => ({ a: 'x' }) })
`
)

c(
  COL,
  'function names that sanitise to the same type name',
  `export const getUser = pikkuFunc<{ id: string }, { name: string }>({ func: async () => ({ name: 'a' }) })
export const get_user = pikkuFunc<{ id: number }, { name: number }>({ func: async () => ({ name: 1 }) })
`
)

// ---------------------------------------------------------------------------
// 10. Types from another package
// ---------------------------------------------------------------------------

const PKG = 'packages'

const SYNTHETIC_TYPES = {
  'package.json': JSON.stringify({
    name: '@synthetic/types',
    version: '1.0.0',
    types: 'index.d.ts',
    main: 'index.js',
  }),
  'index.d.ts': `export interface Money { amount: number; currency: string }
export type Line = { sku: string; price: Money }
export type Order = { id: string; lines: Line[]; meta?: Record<string, unknown> | null }
export declare function makeOrder(): Order
export { Shared } from './shared'
`,
  'shared.d.ts': 'export type Shared = { token: string }\n',
  'index.js': 'module.exports = {}\n',
}
const packages = { '@synthetic/types': SYNTHETIC_TYPES }

c(
  PKG,
  'declared types from a package',
  `import type { Order, Money } from '@synthetic/types'
export const f = pikkuFunc<{ price: Money }, Order>({ func: async () => ({ id: 'a', lines: [] }) })
`,
  { packages }
)

c(
  PKG,
  'inferred output holding a package type',
  `import type { Order } from '@synthetic/types'
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const order = {} as Order
    return { orders: [order] }
  },
})
`,
  { packages }
)

c(
  PKG,
  'inferred output from a package function',
  `import { makeOrder } from '@synthetic/types'
export const f = pikkuFunc({ func: async (_s, _d: { q: string }) => ({ order: makeOrder() }) })
`,
  { packages }
)

c(
  PKG,
  'a type the package re-exports from a sibling file',
  `import type { Shared } from '@synthetic/types'
export const f = pikkuFunc({
  func: async (_s, d: { q: string }) => {
    const shared: Shared = { token: d.q }
    return { shared }
  },
})
`,
  { packages }
)

c(
  PKG,
  'package type and a local type with clashing names',
  `import type { Line } from '@synthetic/types'
type Order = { local: true }
export const f = pikkuFunc<{ line: Line }, { order: Order }>({ func: async () => ({ order: { local: true } }) })
`,
  { packages }
)

// ---------------------------------------------------------------------------
// 11. JSDoc descriptions and tags
// ---------------------------------------------------------------------------

const DOC = 'jsdoc'

c(
  DOC,
  'descriptions on a type and its properties',
  `/** A user of the system. */
type User = {
  /** The unique id. */
  id: string
  /** Display name, may be empty. */
  name: string
}
export const f = pikkuFunc<User, { user: User }>({ func: async (_s, d) => ({ user: d }) })
`,
  { mustContain: ['A user of the system.', 'The unique id.'] }
)

c(
  DOC,
  'validation tags',
  `type Form = {
  /** @minimum 1 @maximum 10 */
  count: number
  /** @minLength 2 @maxLength 20 */
  name: string
  /** @format email */
  email: string
  /** @pattern ^[a-z]+$ */
  slug: string
  /** @default 5 */
  retries?: number
  /** @minItems 1 */
  tags: string[]
}
export const f = pikkuFunc<Form, Form>({ func: async (_s, d) => d })
`,
  { mustContain: ['"minimum"', '"format"'] }
)

c(
  DOC,
  'deprecated, example and title tags',
  `/**
 * Legacy shape.
 * @deprecated use V2
 * @title Legacy
 */
type Old = {
  /** @example "abc" */
  id: string
  /** @deprecated */
  gone?: string
}
export const f = pikkuFunc<Old, Old>({ func: async (_s, d) => d })
`
)

c(
  DOC,
  'JSDoc on an interface used in an inferred output',
  `/** Row of a table. */
interface Row {
  /** Primary key. */
  id: string
}
export const f = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const row: Row = { id: 'a' }
    return { row }
  },
})
`,
  { mustContain: ['Row of a table.'] }
)

c(
  DOC,
  'JSDoc on declared contract types',
  `/** Input of f. */
type In = {
  /** @format date-time */
  at: string
}
/** Output of f. */
type Out = { ok: boolean }
export const f = pikkuFunc<In, Out>({ func: async () => ({ ok: true }) })
`
)

// ---------------------------------------------------------------------------
// 12. Schema options
// ---------------------------------------------------------------------------

const OPT = 'options'

c(
  OPT,
  'schemasFromTypes adds a schema for an exported type',
  `export type Extra = { note: string }
export const f = pikkuFunc<{ q: string }, { ok: boolean }>({ func: async () => ({ ok: true }) })
`,
  { schemaConfig: { schemasFromTypes: ['Extra'] } }
)

c(
  OPT,
  'additionalProperties true',
  `type X = { a: string }
export const f = pikkuFunc<X, { x: X }>({ func: async (_s, d) => ({ x: d }) })
`,
  { schemaConfig: { schema: { additionalProperties: true } } }
)

// ---------------------------------------------------------------------------
// 8. Schemas declared with zod, on their own and next to inferred ones. Zod
//    schemas are runtime values, so each engine hands them to its converter
//    (QuickJS, falling back to Node); the TypeScript-typed side goes through
//    the schema generator. A function mixes the two when one of its input and
//    output is a zod schema and the other is inferred.
// ---------------------------------------------------------------------------

const ZOD = 'zod'
const ZIMPORT = "import { z } from 'zod'\n"

c(
  ZOD,
  'zod output, inferred input',
  ZIMPORT +
    `export const Out = z.object({ id: z.string(), count: z.number().int(), tags: z.array(z.string()) })
export const f = pikkuFunc({
  output: Out,
  func: async (_s, d: { q: string }) => ({ id: d.q, count: 1, tags: [] }),
})
`,
  { zod: true, local: true, mustContain: ['"count"', '"integer"'] }
)

c(
  ZOD,
  'zod input, inferred output',
  ZIMPORT +
    `export const In = z.object({ id: z.string(), limit: z.number().optional() })
export const f = pikkuFunc({
  input: In,
  func: async (_s, d) => ({ ok: true as const, id: d.id }),
})
`,
  { zod: true, local: true, mustContain: ['"limit"', '"const":true'] }
)

c(
  ZOD,
  'zod input and zod output',
  ZIMPORT +
    `export const In = z.object({ id: z.string() })
export const Out = z.object({ id: z.string(), role: z.enum(['admin', 'user']), note: z.string().nullable() })
export const f = pikkuFunc({
  input: In,
  output: Out,
  func: async (_s, d) => ({ id: d.id, role: 'user' as const, note: null }),
})
`,
  { zod: true, local: true, mustContain: ['"admin"', '"user"'] }
)

c(
  ZOD,
  'zod output next to an inferred output holding a named type, in two functions',
  ZIMPORT +
    `type Row = { id: string }
export const Zoned = z.object({ rows: z.array(z.object({ id: z.string() })) })
export const zoned = pikkuFunc({
  output: Zoned,
  func: async (_s, _d: { q: string }) => ({ rows: [] }),
})
export const inferred = pikkuFunc({
  func: async (_s, _d: { q: string }) => {
    const row: Row = { id: 'a' }
    return { rows: [row] }
  },
})
`,
  {
    zod: true,
    mustContain: ['"ZonedOutput"', '"InferredOutput"', '"#/definitions/Row"'],
  }
)

c(
  ZOD,
  'zod input with an inferred ternary output (the PKU492 shape)',
  ZIMPORT +
    `export const In = z.object({ ok: z.boolean() })
export const f = pikkuFunc({
  input: In,
  func: async (_s, d) =>
    d.ok ? { ok: true as const, n: 1 } : { ok: false as const, reason: 'no' },
})
`,
  { zod: true, local: true, mustContain: ['"reason"'] }
)

c(
  ZOD,
  'zod input with an inferred array output of a named type',
  ZIMPORT +
    `export type Item = { id: string }
export const In = z.object({ q: z.string() })
export const f = pikkuFunc({
  input: In,
  func: async (_s, _d) => {
    const items: Item[] = []
    return items
  },
})
`,
  {
    zod: true,
    local: true,
    mustContain: ['"type":"array"', '"#/definitions/Item"'],
  }
)

c(
  ZOD,
  'zod output with unions, records and a default',
  ZIMPORT +
    `export const Out = z.object({
  v: z.union([z.string(), z.number()]),
  meta: z.record(z.string(), z.boolean()),
  size: z.number().default(1),
})
export const f = pikkuFunc({
  output: Out,
  func: async (_s, _d: { q: string }) => ({ v: 'a', meta: {}, size: 1 }),
})
`,
  { zod: true, local: true, mustContain: ['"meta"', '"size"'] }
)

c(
  ZOD,
  'zod schema that says z.unknown() explicitly, next to an inferred output',
  ZIMPORT +
    `export const Out = z.object({ id: z.string(), payload: z.unknown() })
export const f = pikkuFunc({
  output: Out,
  func: async (_s, _d: { q: string }) => ({ id: 'a', payload: 1 }),
})
export const g = pikkuFunc({
  func: async (_s, _d: { q: string }) => ({ id: 'a' }),
})
`,
  { zod: true, local: true, mustContain: ['"payload"', '"GOutput"'] }
)
