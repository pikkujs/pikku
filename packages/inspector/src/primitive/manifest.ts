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
const bindings = z.strictObject({
  requires: z.array(reference),
  produces: z.array(reference),
  func: reference.optional(),
  workflow: reference.optional(),
})
export const system = bindings.refine(
  (s) => !!s.func !== !!s.workflow,
  'Expected exactly one func or workflow'
)
const binding = z.union([
  z.strictObject({ from: field }),
  z.strictObject({ wrap: field }),
])
export const primitive = z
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

export const manifest = z.object({
  version: z.literal(1),
  primitives: z.record(field, primitive),
})
export type Declaration = {
  kind: string
  origin: z.infer<typeof origin>
  config: Record<string, unknown>
  system: z.infer<typeof system>
}
export type PrimitiveMetadata = z.infer<typeof manifest> & {
  declarations: Record<string, Declaration>
  worlds?: Record<string, { systems: string[] }>
}

export function instantiate(
  origin: Declaration['origin'],
  definition: z.infer<typeof primitive>,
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
