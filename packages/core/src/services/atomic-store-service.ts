import type { StandardSchemaV1 } from '@standard-schema/spec'

/** Operations available inside a compiled pikkuAtomicFunc. Read before writing. */
export interface AtomicStore {
  /** An integer counter defaults to zero. */
  get(bucket: string, field: string): Promise<number>
  read(bucket: string, field: string): Promise<string | null>
  exists(key: string): Promise<boolean>
  set(bucket: string, field: string, value: string): Promise<void>
  del(bucket: string, field: string): Promise<void>
  increment(bucket: string, field: string, amount: number): Promise<void>
  decrement(bucket: string, field: string, amount: number): Promise<void>
  /** Members with a deadline later than the store's clock. */
  active(bucket: string): Promise<number>
  lease(bucket: string, member: string, durationMs: number): Promise<void>
  release(bucket: string, member: string): Promise<void>
  append(stream: string, field: string, value: string): Promise<void>
}

export interface AtomicFunction<
  I extends StandardSchemaV1 = StandardSchemaV1,
  O extends StandardSchemaV1 = StandardSchemaV1,
> {
  name: string
  description: string
  input: I
  output: O
}

/** The inspector compiles the body at build time. There is no local execution fallback. */
export function pikkuAtomicFunc<
  I extends StandardSchemaV1,
  O extends StandardSchemaV1,
>(
  definition: AtomicFunction<I, O> & {
    func: (
      store: AtomicStore,
      input: StandardSchemaV1.InferOutput<I>
    ) => Promise<StandardSchemaV1.InferInput<O>>
  }
): AtomicFunction<I, O> {
  const { name, description, input, output } = definition
  return { name, description, input, output }
}

/** Produced by pikku all. Every store key is a literal or a top-level input field. */
export interface CompiledAtomicFunction {
  definition: AtomicFunction
  keys: readonly (string | { input: string })[]
  lua: string
}

export interface AtomicStoreService {
  run<I extends StandardSchemaV1, O extends StandardSchemaV1>(
    operation: AtomicFunction<I, O>,
    input: StandardSchemaV1.InferInput<I>
  ): Promise<StandardSchemaV1.InferOutput<O>>
}

/** Validate both sides of the remote call with the original declaration's schemas. */
export function createAtomicStore(
  execute: (operation: AtomicFunction, data: unknown) => Promise<unknown>
): AtomicStoreService {
  return {
    async run<I extends StandardSchemaV1, O extends StandardSchemaV1>(
      operation: AtomicFunction<I, O>,
      data: StandardSchemaV1.InferInput<I>
    ): Promise<StandardSchemaV1.InferOutput<O>> {
      const input = await operation.input['~standard'].validate(data)
      if (input.issues)
        throw new TypeError('Invalid atomic input for ' + operation.name)
      const result = await execute(operation, input.value)
      const output = await operation.output['~standard'].validate(result)
      if (output.issues)
        throw new TypeError('Invalid atomic output for ' + operation.name)
      return output.value
    },
  }
}
