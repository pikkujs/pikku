/**
 * What a run extension adds to a workflow's wire, declared so a compiled graph
 * can call it and nothing else: the methods a `wireCall` node may call, and the
 * wire properties a `["wire", …]` expression may read. The extension names them
 * when it decorates the wire; core holds the declaration beside the wire.
 */
export interface WireExtensionDeclaration {
  /** Wire methods a graph may call by name. */
  methods: readonly string[]
  /** Wire properties a graph may read, never function-valued. */
  readable?: readonly string[]
}

const declared = new WeakMap<object, WireExtensionDeclaration>()

export const declareWireExtension = (
  wire: object,
  declaration: WireExtensionDeclaration
): void => {
  declared.set(wire, declaration)
}

export const getWireExtension = (
  wire: object
): WireExtensionDeclaration | undefined => declared.get(wire)
