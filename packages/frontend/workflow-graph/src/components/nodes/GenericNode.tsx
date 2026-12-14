import React from 'react'
import type { Node } from '@xyflow/react'
import type { GraphNodeProps } from '../../types'
import type { LucideIcon } from 'lucide-react'
import {
  Code,
  Flag,
  Hourglass,
  OctagonX,
  Send,
  ShieldCheck,
  UserCheck,
} from 'lucide-react'
import { FlowNode } from './FlowNode'
import { useGraphActions } from '../../context/GraphHostContext'
import { useGraphHighlight } from '../../context/GraphHostContext'

interface GenericNodeData {
  flow?: string
  colorKey: string
  title: string
  description?: string
}

const flowIcons: Record<string, LucideIcon> = {
  try: ShieldCheck,
  milestone: Flag,
  waitFor: Hourglass,
  approval: UserCheck,
  fail: OctagonX,
  wireCall: Send,
}

const flowTitles: Record<string, string> = {
  try: 'Try',
  milestone: 'Milestone',
  waitFor: 'Wait for',
  approval: 'Approval',
  fail: 'Fail',
  wireCall: 'Call',
}

export const GenericNode: React.FC<GraphNodeProps<GenericNodeData>> = ({
  data,
  id,
}) => {
  const { openWorkflowStep } = useGraphActions()
  const graphHighlight = useGraphHighlight()

  const highlightType = !graphHighlight
    ? null
    : graphHighlight.focusedNodeId === id
      ? ('focused' as const)
      : graphHighlight.referencedNodeId === id
        ? ('referenced' as const)
        : null

  const handleClick = React.useCallback(() => {
    openWorkflowStep(id, data.flow ?? 'generic')
  }, [id, data.flow, openWorkflowStep])

  return (
    <FlowNode
      icon={flowIcons[data.flow ?? ''] ?? Code}
      colorKey={data.colorKey}
      hasInput={true}
      outputHandles={[{ id: 'default', label: '' }]}
      label={data.title}
      subtitle={data.description}
      onClick={handleClick}
      highlightType={highlightType}
      nodeId={id}
    />
  )
}

export const getGenericNodeConfig = (
  id: string,
  position: { x: number; y: number },
  step: any
): Node => {
  const flow: string | undefined = step.flow
  const kind = flowTitles[flow ?? ''] ?? flow ?? 'Step'
  const detail = [
    step.checkRpc,
    step.reason,
    step.errorName,
    step.args?.[1],
  ].find((value): value is string => typeof value === 'string')
  return {
    id,
    type: 'genericNode',
    position,
    data: {
      flow,
      colorKey: flow === 'fail' ? 'gray' : 'workflow',
      title: step.stepName ?? kind,
      description: step.stepName ? (detail ?? kind) : detail,
      nodeType: 'flow',
    },
  }
}
