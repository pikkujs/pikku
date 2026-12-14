import React from 'react'
import { BaseEdge, EdgeLabelRenderer, type EdgeProps } from '@xyflow/react'

type Point = { x: number; y: number }

const CORNER = 8

function roundedPath(points: Point[]): string {
  let path = `M ${points[0].x} ${points[0].y}`
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]
    const curr = points[i]
    const next = points[i + 1]
    const r = Math.min(
      CORNER,
      Math.hypot(curr.x - prev.x, curr.y - prev.y) / 2,
      Math.hypot(next.x - curr.x, next.y - curr.y) / 2
    )
    const inDx = Math.sign(curr.x - prev.x)
    const inDy = Math.sign(curr.y - prev.y)
    const outDx = Math.sign(next.x - curr.x)
    const outDy = Math.sign(next.y - curr.y)
    path += ` L ${curr.x - inDx * r} ${curr.y - inDy * r}`
    path += ` Q ${curr.x} ${curr.y} ${curr.x + outDx * r} ${curr.y + outDy * r}`
  }
  const last = points[points.length - 1]
  return `${path} L ${last.x} ${last.y}`
}

const ARROW = 10

/** Where a short route name sits: on the stretch entering the target, so it
 *  reads as that route's name, unless that stretch is too short to hold it. */
function labelSpot(points: Point[]): Point {
  const middle = (a: Point, b: Point) => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  })
  const n = points.length
  if (n < 2) return points[0]
  const last = [points[n - 2], points[n - 1]] as const
  const lastLength = Math.hypot(last[1].x - last[0].x, last[1].y - last[0].y)
  if (lastLength >= 36) {
    const clear = (lastLength - ARROW) / lastLength
    return middle(last[0], {
      x: last[0].x + (last[1].x - last[0].x) * clear,
      y: last[0].y + (last[1].y - last[0].y) * clear,
    })
  }
  let best = { length: -1, at: middle(...last) }
  for (let i = 1; i < n; i++) {
    const length = Math.hypot(
      points[i].x - points[i - 1].x,
      points[i].y - points[i - 1].y
    )
    if (length > best.length)
      best = { length, at: middle(points[i - 1], points[i]) }
  }
  return best.at
}

export const ElkEdge: React.FC<EdgeProps> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  label,
  labelStyle,
  style,
  markerEnd,
}) => {
  const points = (data?.points as Point[] | undefined) ?? [
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
  ]

  const labelAt = data?.labelAt as Point | undefined
  const onLine = labelAt ? null : labelSpot(points)

  return (
    <>
      <BaseEdge
        id={id}
        path={roundedPath(points)}
        style={style}
        markerEnd={markerEnd}
      />
      {label && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pkwg-edge-label"
            style={{
              transform: labelAt
                ? `translate(${labelAt.x}px, ${labelAt.y}px)`
                : `translate(${onLine!.x}px, ${onLine!.y}px) translate(-50%, -50%)`,
              ...(style?.opacity !== undefined ? { opacity: 0.6 } : {}),
              ...labelStyle,
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
