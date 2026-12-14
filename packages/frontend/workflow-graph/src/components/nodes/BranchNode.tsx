import React from 'react'
import type { Node } from '@xyflow/react'
import type { GraphNodeProps } from '../../types'
import { FlowNode } from './FlowNode'
import { Split } from 'lucide-react'
import { useGraphActions } from '../../context/GraphHostContext'
import { useGraphHighlight } from '../../context/GraphHostContext'

interface BranchNodeData {
  colorKey: string
  condition?: string
  hasElse?: boolean
  branchCount?: number
  stepName?: string
  /** The one condition of a yes/no branch; its routes then read Yes and No. */
  expression?: string
}

type HighlightType = 'focused' | 'referenced' | null

export const BranchNode: React.FC<GraphNodeProps<BranchNodeData>> = ({
  data,
  id,
}) => {
  const { openWorkflowStep } = useGraphActions()
  const graphHighlight = useGraphHighlight()

  const highlightType: HighlightType = React.useMemo(() => {
    if (!graphHighlight) return null
    if (graphHighlight.focusedNodeId === id) return 'focused'
    if (graphHighlight.referencedNodeId === id) return 'referenced'
    return null
  }, [graphHighlight, id])

  const handleClick = React.useCallback(() => {
    openWorkflowStep(id, 'branch')
  }, [id, openWorkflowStep])

  return (
    <FlowNode
      icon={Split}
      colorKey={data.colorKey}
      hasInput={true}
      outputHandles={[{ id: 'out' }]}
      label={data.stepName ?? 'If'}
      subtitle={data.expression}
      onClick={handleClick}
      highlightType={highlightType}
      nodeId={id}
    />
  )
}

export const getBranchNodeConfig = (
  id: string,
  position: { x: number; y: number },
  step: any
): Node => {
  const hasElse = !!step.elseEntry
  const branchCount = step.branches?.length || (step.thenEntry ? 1 : 0)
  const condition = step.branches?.[0]?.condition ?? step.condition

  return {
    id,
    type: 'branchNode',
    position,
    data: {
      colorKey: 'workflow',
      condition: step.condition || 'condition',
      hasElse,
      branchCount,
      stepName: step.stepName,
      expression:
        branchCount === 1 && typeof condition?.expression === 'string'
          ? condition.expression
          : undefined,
      nodeType: 'flow',
    },
  }
}
