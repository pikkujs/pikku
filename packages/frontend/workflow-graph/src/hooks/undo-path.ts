import { MarkerType, type Edge, type Node } from '@xyflow/react'
import { undoStateOf, type WorkflowGraphRun } from '../context/GraphHostContext'
import type { FlowDirection } from '../context/FlowDirectionContext'
import { token } from '../colors'
import { TILE } from '../layout-constants'

const CLEARANCE = 18

/** The dashed path an undo takes back through the run: from the step that
 *  failed, over every step being undone, newest first. Null when there is
 *  nothing to walk back over. */
export function undoPathEdge(
  nodes: Node[],
  run: WorkflowGraphRun | null,
  direction: FlowDirection
): Edge | null {
  if (!run?.runId) return null
  const vertical = direction === 'DOWN'
  const along = (n: Node) => (vertical ? n.position.y : n.position.x)
  const furthestFirst = (a: Node, b: Node) => along(b) - along(a)

  const undone = nodes.filter((n) => undoStateOf(run, n.id)).sort(furthestFirst)
  if (undone.length === 0) return null
  const failed = nodes
    .filter(
      (n) =>
        String(run.stepStates.get(n.id)?.status) === 'failed' &&
        along(n) > along(undone[0])
    )
    .sort(furthestFirst)
  const route = [...failed.slice(0, 1), ...undone]
  if (route.length < 2) return null

  const first = route[0].position
  const last = route[route.length - 1].position
  const half = TILE / 2
  let path: string
  if (vertical) {
    const x = Math.min(...route.map((n) => n.position.x)) - CLEARANCE + 2
    path = `M${first.x} ${first.y + half} H${x} V${last.y + half} H${last.x - 4}`
  } else {
    const y = Math.min(...route.map((n) => n.position.y)) - CLEARANCE
    path = `M${first.x + half - 6} ${first.y - 3} V${y} H${last.x + half + 6} V${last.y - 6}`
  }

  return {
    id: 'pkwg-undo-path',
    type: 'undo',
    source: route[0].id,
    target: route[route.length - 1].id,
    data: { path },
    selectable: false,
    focusable: false,
    style: {
      stroke: token.warnInk,
      strokeWidth: 1.5,
      strokeDasharray: '6 4',
    },
    markerEnd: {
      type: MarkerType.ArrowClosed,
      color: token.warnInk,
      width: 18,
      height: 18,
    },
  }
}
