import { z } from 'zod'
import { projectSystem } from '@pikku/core/internal/primitive'

const field = z
  .string()
  .regex(/^[A-Za-z_$][\w$]*$/)
  .refine((name) => name !== '__proto__')
const origin = z.strictObject({ module: z.string().min(1), export: field })
const source = z.strictObject({
  owner: z.string().min(1),
  module: z.string().min(1),
})
const reference = z.union([
  origin,
  source.extend({ export: field }),
  source.extend({ local: field }),
])
/** Words for people, for tools that show an app's systems. */
const words = {
  title: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
}
const bindings = z.strictObject({
  ...words,
  requires: z.array(reference),
  produces: z.array(reference),
  func: reference.optional(),
  workflow: reference.optional(),
})
export const system = bindings.refine(
  (s) => !!s.func !== !!s.workflow,
  'Expected exactly one func or workflow'
)
const taken = z.strictObject({ from: field })
const binding = z.union([taken, z.strictObject({ wrap: field })])
const systemPrimitive = z
  .strictObject({
    kind: z.string().min(1),
    schema: reference,
    subpath: z
      .string()
      .regex(/^\.\/[\w./-]+$/)
      .optional(),
    extends: z.literal('defineSystem'),
    defaults: bindings.partial().default({}),
    map: z
      .strictObject({
        requires: binding,
        produces: binding,
        func: binding,
        workflow: binding,
        title: taken,
        description: taken,
      })
      .partial(),
  })
  .superRefine(({ defaults, map }, ctx) => {
    const keys = [...Object.keys(defaults), ...Object.keys(map)]
    if (
      new Set(keys).size !== keys.length ||
      !keys.includes('requires') ||
      !keys.includes('produces') ||
      keys.includes('func') === keys.includes('workflow')
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'Bind requires, produces and one of func or workflow exactly once',
      })
    }
  })

const registration = z.strictObject({
  kind: z.string().min(1),
  schema: reference,
  subpath: z
    .string()
    .regex(/^\.\/[\w./-]+$/)
    .optional(),
  register: z.strictObject({ service: field }),
})

export const primitive = z.union([systemPrimitive, registration])

const worldMembers = z
  .record(
    z.string().regex(/^(?:[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*)?$/),
    z.strictObject({
      id: z.string().min(1),
      ...words,
      requires: z.array(z.string()),
      produces: z.array(z.string()),
    })
  )
  .refine((m) => Object.keys(m).length > 0)
export const manifest = z.object({
  version: z.literal(1),
  primitives: z.record(field, primitive),
  registrations: z
    .record(
      field,
      z.object({
        kind: z.string().min(1),
        origin,
        file: z.string().min(1),
        config: z.object({ name: z.string().min(1) }).catchall(z.unknown()),
      })
    )
    .optional(),
  worldSystems: z.record(z.string(), worldMembers).optional(),
})
export type Declaration = {
  kind: string
  origin: z.infer<typeof origin>
  config: Record<string, unknown>
  system: z.infer<typeof system>
}
export type PrimitiveMetadata = z.infer<typeof manifest> & {
  declarations: Record<string, Declaration>
  world?: {
    inputs: string[]
    systems: z.infer<typeof worldMembers>
    levels: string[][]
  }
  worlds?: Record<string, { systems: string[] }>
}

export function instantiate(
  origin: Declaration['origin'],
  definition: z.infer<typeof systemPrimitive>,
  config: Declaration['config']
): Declaration {
  const { kind, defaults, map } = definition
  const projected = projectSystem(
    config,
    defaults,
    z.record(field, binding).parse(map)
  )
  return { kind, origin, config, system: system.parse(projected) }
}
