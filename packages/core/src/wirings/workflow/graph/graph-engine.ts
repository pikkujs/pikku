/**
 * Which engine runs a `pikkuWorkflowGraph`: the graph runner, or the wire
 * engine through the graph walker. Internal, and only here while both exist.
 */
export type GraphEngine = 'runner' | 'walker'

let engine: GraphEngine = 'walker'

export const graphEngine = (): GraphEngine => engine

export const setGraphEngine = (next: GraphEngine): void => {
  engine = next
}
