# @pikku/workflow-graph

Renders a Pikku workflow's meta as an interactive graph — layered left→right or
top→bottom via [ELK](https://github.com/kieler/elkjs), drawn with
[@xyflow/react](https://reactflow.dev), with a node type per workflow construct
(rpc, branch, switch, fanout, parallel, filter, sleep, return, cancel, set, …).

```tsx
import { WorkflowGraphView } from '@pikku/workflow-graph'
import '@xyflow/react/dist/style.css'

;<WorkflowGraphView workflow={workflowMeta} />
```

## Host integration

The graph knows nothing about the app around it. Everything it cannot derive
from the workflow meta comes in through one `host` prop:

```tsx
<WorkflowGraphView
  workflow={workflowMeta}
  direction="DOWN"
  host={{
    openFunction: (name) => …,
    openWorkflowStep: (stepId, stepType) => …,
    openChannel: (channelId) => …,
    focusedNodeId,
    referencedNodeId,
    getFunctionMeta: (name) => functionsMeta.find((f) => f.name === name),
    run: { runId, stepStates, status, wire },
  }}
/>
```

Pass `run` to paint a run over the graph: each step node takes its colour from
`stepStates.get(nodeId).status`, so the same component renders both a static
workflow definition and a live or historical run. Steps the run did not reach
keep a white tile, and the routes it did not take are drawn faint and dotted.

A step's undo is its own row, `stepStates.get('<step>:compensate')`, holding
the status of the undo step (`running`, `succeeded`, `failed`) and optionally
a `label` naming it. A step with such a row is painted amber (dark red when
the undo failed), reads "Undoing: <label>", "Undone: <label>" or "Couldn't
undo: <label>" under its name, and a dashed path runs back from the failed step
over every step being undone. A function whose meta has `compensate: true`
carries a ↶ badge even with no run.

## Peer dependencies

`react`, `react-dom`, `@pikku/react` and `@pikku/core`.

## Styling

The step tiles, edges and labels carry their own stylesheet, which reads the
shadcn tokens (`--foreground`, `--card`, `--border`, `--muted-foreground`,
`--ring`, `--chart-1` to `--chart-5`) and falls back to a built-in palette for
any the host does not define. Override a node accent with
`--pikku-node-<colorKey>`, a run state's tile fill with
`--pikku-status-<status>` (`completed`, `failed`, `running`, `suspended`,
`compensating`, `compensated`, `compensation_failed`, `cancelled`), and the
canvas with `--pikku-graph-background`, `--pikku-graph-edge` and
`--pikku-graph-dots`. The card-shaped nodes (channels, inline steps) still use
Tailwind classes, so a host showing those needs Tailwind to scan this
package's source, for example
`@source "../node_modules/@pikku/workflow-graph/src";`.
