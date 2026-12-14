import type { Node } from '@xyflow/react'
import type { FlowDirection } from '../context/FlowDirectionContext'
import {
  TILE,
  LABEL_GAP,
  LABEL_SPACE,
  LABEL_WIDTH_DOWN,
  LABEL_WIDTH_RIGHT,
} from '../layout-constants'

/** Room above the top row for undo badges and the undo path. */
const HEADROOM = 24

/** The area the graph draws on, labels included: a tile's label hangs
 *  outside the node xyflow measures, so fitting to nodes alone clips it. */
export function graphBounds(
  nodes: Node[],
  direction: FlowDirection
): { x: number; y: number; width: number; height: number } | null {
  if (nodes.length === 0) return null
  const vertical = direction === 'DOWN'
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const { x, y } = node.position
    const w = node.measured?.width ?? node.width ?? TILE
    const h = node.measured?.height ?? node.height ?? TILE
    const tile = w === TILE && h === TILE
    const overhang = tile && !vertical ? (LABEL_WIDTH_RIGHT - TILE) / 2 : 0
    minX = Math.min(minX, x - overhang - (tile && vertical ? HEADROOM : 0))
    minY = Math.min(minY, y - (tile ? HEADROOM : 0))
    maxX = Math.max(
      maxX,
      x + w + overhang + (tile && vertical ? LABEL_GAP + LABEL_WIDTH_DOWN : 0)
    )
    maxY = Math.max(maxY, y + h + (tile && !vertical ? LABEL_SPACE : 0))
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** The node a reader starts from: the first one along the flow. */
export function entryNode(
  nodes: Node[],
  direction: FlowDirection
): Node | null {
  const vertical = direction === 'DOWN'
  const along = (n: Node) => (vertical ? n.position.y : n.position.x)
  return nodes.reduce<Node | null>(
    (first, n) => (!first || along(n) < along(first) ? n : first),
    null
  )
}
