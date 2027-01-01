import { projectSystem, type Field, type Projected } from './project.js'

/** A named piece of state. Declaring it does not allocate storage. */
export const defineComponent = <
  const T extends { name: string; schema: unknown },
>(
  definition: T
): T => definition

type Component = { name: string }
type Handler =
  ((...args: never[]) => unknown) | { func: (...args: never[]) => unknown }
type System = {
  requires: readonly Component[]
  produces: readonly Component[]
  /** Its name for people, such as "Plan the baking". */
  title?: string
  /** What it does, in a sentence for people who do not read the code. */
  description?: string
} & ({ func: Handler; workflow?: never } | { workflow: Handler; func?: never })

/** Describe an execution dependency without running the function or workflow. */
export const defineSystem = <const T extends System>(definition: T): T =>
  definition

/** Group the systems a host can use. Membership alone never dispatches work. */
export function defineWorld<const S extends readonly System[]>(definition: {
  systems: S
}) {
  const { systems } = definition
  if (new Set(systems).size !== systems.length)
    throw new Error('Duplicate system in world')
  return Object.freeze({ systems: Object.freeze([...systems]) as Readonly<S> })
}

type Registration<C> = {
  kind: string
  schema: { parse: (input: unknown) => C }
  subpath?: `./${string}`
  register: { service: string }
  extends?: never
  defaults?: never
  map?: never
}

/** Declare named values for a service owned by this addon. Choose providers
 * on each wireAddon instance. No system or world is created. */
export function definePrimitive<C extends { name: string }>(
  definition: Registration<C>
): (config: C) => C

/**
 * Publish a typed domain declaration backed by a system. Mapping is data so
 * inspection never has to import the addon or execute its validation schema.
 */
export function definePrimitive<
  C extends object,
  const M extends Record<string, Field<keyof C & string>>,
  const D extends Partial<System> = {},
>(definition: {
  kind: string
  /** Validation only. Mapped values are taken from the declaration itself. */
  schema: { parse: (input: unknown) => C }
  register?: never
  extends: typeof defineSystem
  defaults?: D
  map: M & (D & Projected<C, M> extends System ? unknown : never)
  /** Public package export path when the function is shipped below the root. */
  subpath?: `./${string}`
}): (config: C) => System & D & Projected<C, M>
export function definePrimitive(
  definition:
    | Registration<object>
    | {
        schema: { parse: (input: unknown) => object }
        extends: typeof defineSystem
        defaults?: Partial<System>
        map: Record<string, Field<string>>
        register?: never
      }
) {
  return (config: Record<string, unknown>) => {
    const parsed = definition.schema.parse(config)
    if (definition.register) return parsed
    const system = projectSystem(
      config,
      definition.defaults ?? {},
      definition.map
    )
    return definition.extends(system as System)
  }
}

export { defineWorldSystems, wireWorld, validateWorld } from './composition.js'
