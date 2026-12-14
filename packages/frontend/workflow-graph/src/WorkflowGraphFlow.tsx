import React, { useMemo, useEffect, useRef } from 'react'
import type { NodeTypes, EdgeTypes, Node, Edge } from '@xyflow/react'
import {
  ReactFlow,
  useNodesState,
  useEdgesState,
  MarkerType,
  Background,
  BackgroundVariant,
  useReactFlow,
  useNodesInitialized,
} from '@xyflow/react'
import type { WorkflowGraphViewProps } from './WorkflowGraphView'
import { WiringNode } from './components/nodes/WiringNode'
import { FunctionNode } from './components/nodes/FunctionNode'
import { ChannelNode } from './components/nodes/ChannelNode'
import { DecisionNode } from './components/nodes/DecisionNode'
import { SleepNode } from './components/nodes/SleepNode'
import { SuspendNode } from './components/nodes/SuspendNode'
import { InlineNode } from './components/nodes/InlineNode'
import { BranchNode } from './components/nodes/BranchNode'
import { FanoutNode } from './components/nodes/FanoutNode'
import { ReturnNode } from './components/nodes/ReturnNode'
import { CancelNode } from './components/nodes/CancelNode'
import { SwitchNode } from './components/nodes/SwitchNode'
import { ArrayPredicateNode } from './components/nodes/ArrayPredicateNode'
import { FilterNode } from './components/nodes/FilterNode'
import { ParallelNode } from './components/nodes/ParallelNode'
import { ChannelWiringNode } from './components/nodes/ChannelWiringNode'
import { SetNode } from './components/nodes/SetNode'
import { GenericNode } from './components/nodes/GenericNode'
import { ElkEdge } from './components/edges/ElkEdge'
import { UndoEdge } from './components/edges/UndoEdge'
import { undoPathEdge } from './hooks/undo-path'
import { graphStyles } from './graph-styles'
import { token } from './colors'
import { entryNode, graphBounds } from './hooks/graph-bounds'
import { MIN_INITIAL_ZOOM, TILE } from './layout-constants'
import { createWorkflowFlow } from './hooks/create-workflow-flow'
import { useElkLayout } from './hooks/useElkLayout'
import {
  GraphHostProvider,
  useGraphHost,
  type WorkflowGraphRun,
} from './context/GraphHostContext'
import '@xyflow/react/dist/style.css'

const graphNodeTypes = {
  functionNode: FunctionNode,
  wiringNode: WiringNode,
  channelNode: ChannelNode,
  decisionNode: DecisionNode,
  sleepNode: SleepNode,
  suspendNode: SuspendNode,
  inlineNode: InlineNode,
  genericNode: GenericNode,
  branchNode: BranchNode,
  fanoutNode: FanoutNode,
  returnNode: ReturnNode,
  cancelNode: CancelNode,
  switchNode: SwitchNode,
  arrayPredicateNode: ArrayPredicateNode,
  filterNode: FilterNode,
  parallelNode: ParallelNode,
  channelWiringNode: ChannelWiringNode,
  setNode: SetNode,
}

const REACHED = new Set([
  'running',
  'succeeded',
  'completed',
  'failed',
  'suspended',
  'cancelled',
  'compensating',
  'compensated',
  'compensation_failed',
])

const STRUCTURAL = new Set([
  'branchNode',
  'switchNode',
  'parallelNode',
  'fanoutNode',
  'filterNode',
  'arrayPredicateNode',
  'setNode',
])

const NOT_TAKEN = { strokeDasharray: '2 5', opacity: 0.45 }

function reachedNodes(
  nodes: Node[],
  edges: Edge[],
  run: WorkflowGraphRun
): Set<string> {
  const recorded = new Set(run.stepStates.keys())
  const reached = new Set(
    [...run.stepStates]
      .filter(([, s]) => REACHED.has(String(s.status)))
      .map(([id]) => id)
  )
  let grew = true
  while (grew) {
    grew = false
    for (const node of nodes) {
      if (
        reached.has(node.id) ||
        recorded.has(node.id) ||
        !(
          STRUCTURAL.has(node.type ?? '') ||
          (node.data as any)?.nodeType === 'wiring'
        )
      )
        continue
      if (edges.some((e) => e.source === node.id && reached.has(e.target))) {
        reached.add(node.id)
        grew = true
      }
    }
  }
  return reached
}

/** The run as the nodes see it: a structural step (a branch, a loop, a set)
 *  keeps no row of its own, so one the run passed through is painted done. */
function withPassedSteps(
  nodes: Node[],
  edges: Edge[],
  run: WorkflowGraphRun | null
): WorkflowGraphRun | null {
  if (!run?.runId) return run
  const reached = reachedNodes(nodes, edges, run)
  const passed = nodes.filter(
    (n) =>
      STRUCTURAL.has(n.type ?? '') &&
      reached.has(n.id) &&
      !run.stepStates.has(n.id)
  )
  if (passed.length === 0) return run
  const stepStates = new Map(run.stepStates)
  for (const n of passed) stepStates.set(n.id, { status: 'completed' })
  return { ...run, stepStates }
}

function paintTakenRoutes(
  nodes: Node[],
  edges: Edge[],
  run: WorkflowGraphRun | null
): Edge[] {
  if (!run?.runId) return edges
  const reached = reachedNodes(nodes, edges, run)
  const finished = (id: string) =>
    ['succeeded', 'completed'].includes(String(run.stepStates.get(id)?.status))
  const joins = (e: Edge) =>
    reached.has(e.source) &&
    reached.has(e.target) &&
    (!e.data?.back || finished(e.source))
  return edges.map((edge) => {
    const taken =
      joins(edge) &&
      !(
        edge.data?.skip &&
        edges.some(
          (other) =>
            other !== edge && other.source === edge.source && joins(other)
        )
      )
    return taken ? edge : { ...edge, style: { ...edge.style, ...NOT_TAKEN } }
  })
}

export const nodeTypes = graphNodeTypes as unknown as NodeTypes

const graphEdgeTypes = {
  elk: ElkEdge,
  undo: UndoEdge,
}

export const edgeTypes = graphEdgeTypes as unknown as EdgeTypes

/** Inner flow of WorkflowGraphView: createWorkflowFlow → ELK layout → xyflow.
 *  Must render inside a ReactFlowProvider (WorkflowGraphView supplies it). */
export const WorkflowGraphFlow: React.FC<WorkflowGraphViewProps> = ({
  workflow,
  direction = 'RIGHT',
  onPaneClick,
}) => {
  const { setViewport } = useReactFlow()
  const rootRef = useRef<HTMLDivElement>(null)
  const host = useGraphHost()
  const run = host.run ?? null

  const { nodes: flowNodes, edges: initialEdges } = useMemo(() => {
    return createWorkflowFlow(workflow)
  }, [workflow])

  const layoutResult = useElkLayout(flowNodes, initialEdges, direction)

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [edges, setEdges] = useEdgesState<Edge>([])

  const measured = useNodesInitialized()

  useEffect(() => {
    if (layoutResult.nodes.length > 0) {
      setNodes(layoutResult.nodes)
      setEdges(layoutResult.edges)
    }
  }, [layoutResult, setNodes, setEdges])

  useEffect(() => {
    if (!measured) return
    const timer = setTimeout(() => {
      const rect = rootRef.current?.getBoundingClientRect()
      const width = rect?.width ?? 0
      const height = rect?.height ?? 0
      const box = graphBounds(nodes, direction)
      if (!box || !width || !height) return
      const pad = 32
      const fit = Math.min(
        1,
        (width - pad * 2) / box.width,
        (height - pad * 2) / box.height
      )
      const zoom = Math.max(MIN_INITIAL_ZOOM, fit)
      const vertical = direction === 'DOWN'
      const tooWide = !vertical && box.width * zoom > width - pad * 2
      const tooTall = vertical && box.height * zoom > height - pad * 2
      // A graph too long to fit at a readable zoom opens at its entry and is
      // panned along, rather than shrunk until nothing can be read.
      const entry = tooWide || tooTall ? entryNode(nodes, direction) : null
      // setViewport only resolves a viewport animation (boolean); nothing to propagate
      void setViewport({
        zoom,
        x: tooWide
          ? pad - box.x * zoom
          : entry
            ? width / 2 - (entry.position.x + TILE / 2) * zoom
            : (width - box.width * zoom) / 2 - box.x * zoom,
        y: tooTall
          ? pad - box.y * zoom
          : entry && box.height * zoom > height - pad * 2
            ? height / 2 - (entry.position.y + TILE / 2) * zoom
            : (height - box.height * zoom) / 2 - box.y * zoom,
      })
    }, 30)
    return () => clearTimeout(timer)
    // refit when a new layout lands, not when a node is dragged
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measured, layoutResult, direction, setViewport])

  const paintedEdges = useMemo(() => {
    const painted = paintTakenRoutes(layoutResult.nodes, edges, run)
    const undo = undoPathEdge(layoutResult.nodes, run, direction)
    return undo ? [...painted, undo] : painted
  }, [layoutResult.nodes, edges, run, direction])

  const nodeHost = useMemo(
    () => ({ ...host, run: withPassedSteps(layoutResult.nodes, edges, run) }),
    [host, layoutResult.nodes, edges, run]
  )

  return (
    <div
      ref={rootRef}
      className="pkwg-root"
      style={{ width: '100%', height: '100%' }}
    >
      <style>{graphStyles}</style>
      <GraphHostProvider host={nodeHost}>
        <ReactFlow
          nodes={nodes}
          edges={paintedEdges}
          onNodesChange={onNodesChange}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultEdgeOptions={{
            style: {
              stroke: token.edge,
              strokeWidth: 1.5,
            },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: token.edge,
              width: 18,
              height: 18,
            },
          }}
          zoomOnScroll={true}
          preventScrolling={false}
          minZoom={0.15}
          nodesConnectable={false}
          nodesDraggable={true}
          proOptions={{ hideAttribution: true }}
          noDragClassName="nodrag"
          onPaneClick={onPaneClick}
        >
          <Background
            color={token.dots}
            variant={BackgroundVariant.Dots}
            gap={18}
            size={1.2}
          />
        </ReactFlow>
      </GraphHostProvider>
    </div>
  )
}
