import React from 'react'
import { BaseEdge, type EdgeProps } from '@xyflow/react'

/** The reverse path of an undo: drawn from `data.path`, which the flow
 *  computes from where the steps being undone sit. */
export const UndoEdge: React.FC<EdgeProps> = ({
  id,
  data,
  style,
  markerEnd,
}) => (
  <BaseEdge
    id={id}
    path={String(data?.path ?? '')}
    style={style}
    markerEnd={markerEnd}
    interactionWidth={0}
  />
)
