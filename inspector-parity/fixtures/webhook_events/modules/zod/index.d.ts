// A stand-in, so the fixture needs no install: schema vendor detection reads
// the declaring file's path (node_modules/zod), not the library.
export declare class ZodString {
  readonly _def: { typeName: 'ZodString' }
}
export declare class ZodObject<T> {
  readonly _def: { typeName: 'ZodObject' }
  readonly shape: T
}
export declare const z: {
  string(): ZodString
  object<T>(shape: T): ZodObject<T>
}
