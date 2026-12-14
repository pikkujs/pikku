import React from 'react'
import { asI18n } from '@pikku/react'
import { Handle, Position } from '@xyflow/react'
import { Undo2 } from 'lucide-react'
import { undoStateOf, useGraphRun } from '../../context/GraphHostContext'
import { nodeColor, statusFill } from '../../colors'
import { useFlowDirection } from '../../context/FlowDirectionContext'
import {
  TILE,
  LABEL_GAP,
  LABEL_WIDTH_DOWN,
  LABEL_WIDTH_RIGHT,
} from '../../layout-constants'

interface OutputHandle {
  id: string
  label?: string
}

type HighlightType = 'focused' | 'referenced' | null

interface FlowNodeProps {
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>
  colorKey: string
  hasInput?: boolean
  outputHandles?: OutputHandle[]
  /** @deprecated tiles share one size; kept so existing callers compile. */
  size?: number
  label?: string
  /** @deprecated labels dim on their own when a run did not reach the step. */
  labelDimmed?: boolean
  subtitle?: string
  onClick?: () => void
  /** @deprecated the accent bar always sits on the trailing edge. */
  borderPosition?: 'left' | 'right' | 'top'
  /** @deprecated every unpainted tile carries its accent bar. */
  showBorder?: boolean
  /** Overrides the kind's accent, e.g. to light up the wire a run came in on. */
  borderColor?: string
  highlightType?: HighlightType
  nodeId?: string
  /** The node's run state when the run keeps no row for it, e.g. the wire
   *  the run came in on. */
  status?: string
  /** The step declares an undo (a `compensate`), shown as a ↶ badge. */
  undoable?: boolean
}

const UNPAINTED = new Set(['pending', 'skipped'])

const UNDO_WORD = {
  compensating: 'Undoing',
  compensated: 'Undone',
  compensation_failed: "Couldn't undo",
} as const

export const FlowNode: React.FC<FlowNodeProps> = ({
  icon: Icon,
  colorKey,
  hasInput = false,
  outputHandles = [],
  label,
  subtitle,
  onClick,
  borderColor,
  highlightType = null,
  nodeId,
  undoable = false,
  status: ownStatus,
}) => {
  const vertical = useFlowDirection() === 'DOWN'
  const run = useGraphRun()
  const size = TILE

  const undo = React.useMemo(
    () => (run?.runId && nodeId ? undoStateOf(run, nodeId) : null),
    [run, nodeId]
  )

  const runStatus = React.useMemo(() => {
    if (!run?.runId || !nodeId) return null
    if (undo) return undo.status
    let status = run.stepStates.get(nodeId)?.status ?? ownStatus
    if (
      !status &&
      !hasInput &&
      run.stepStates.size === 0 &&
      run.status === 'failed'
    ) {
      status = 'failed'
    }
    return status ? String(status) : null
  }, [run, nodeId, hasInput, undo, ownStatus])

  const fill =
    runStatus && !UNPAINTED.has(runStatus)
      ? (statusFill[runStatus] ?? null)
      : null
  const notReached = !!run?.runId && !fill
  const undoWord: string = undo ? UNDO_WORD[undo.status] : ''
  const undoLine = undo?.label ? `${undoWord}: ${undo.label}` : undoWord

  return (
    <div
      className="pkwg-node"
      style={{ width: size }}
      data-testid="workflow-node"
      data-node-id={nodeId}
      data-node-status={runStatus ?? 'none'}
      data-painted={fill ? '' : undefined}
      data-not-reached={notReached ? '' : undefined}
      data-highlight={highlightType ?? undefined}
    >
      <div
        className="pkwg-tile"
        data-clickable={onClick ? '' : undefined}
        style={{
          width: size,
          height: size,
          ...(fill ? { background: fill } : {}),
        }}
        onClick={onClick}
      >
        {hasInput && (
          <Handle
            type="target"
            position={vertical ? Position.Top : Position.Left}
            style={{ cursor: 'default' }}
          />
        )}

        <Icon size={Math.round(size * 0.46)} strokeWidth={2} />

        <i
          className="pkwg-accent"
          style={
            fill
              ? undefined
              : { background: borderColor ?? nodeColor(colorKey) }
          }
        />

        {(undo || undoable) && (
          <span
            className="pkwg-undo"
            data-s={undo?.status ?? 'can'}
            title={undo?.label ?? 'Can be undone'}
          >
            <Undo2 size={12} strokeWidth={2.5} />
          </span>
        )}

        {outputHandles.map((handle, index) => {
          const total = outputHandles.length
          const offsetPercent =
            total === 1 ? 50 : 25 + (50 / (total - 1)) * index
          return (
            <React.Fragment key={handle.id}>
              <Handle
                type="source"
                position={vertical ? Position.Bottom : Position.Right}
                id={handle.id}
                style={{
                  ...(vertical
                    ? { left: `${offsetPercent}%` }
                    : { top: `${offsetPercent}%` }),
                  cursor: 'default',
                }}
              />
              {handle.label && total > 1 && (
                <span
                  className="pkwg-handle-label"
                  style={
                    vertical
                      ? {
                          bottom: -4,
                          left: `${offsetPercent}%`,
                          transform: 'translate(-50%, 100%)',
                        }
                      : {
                          right: -4,
                          top: `${offsetPercent}%`,
                          transform: 'translate(100%, -50%)',
                        }
                  }
                >
                  {asI18n(handle.label)}
                </span>
              )}
            </React.Fragment>
          )
        })}
      </div>
      {(label || subtitle || undo) && (
        <div
          className="pkwg-label"
          style={
            vertical
              ? {
                  left: size + LABEL_GAP,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  textAlign: 'left',
                  width: LABEL_WIDTH_DOWN,
                }
              : {
                  top: size + LABEL_GAP - 3,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  textAlign: 'center',
                  width: LABEL_WIDTH_RIGHT,
                }
          }
        >
          {label && <b title={label}>{asI18n(label)}</b>}
          {subtitle && <small title={subtitle}>{asI18n(subtitle)}</small>}
          {undo && (
            <span className="pkwg-undoline" data-s={undo.status}>
              {asI18n(undoLine)}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
