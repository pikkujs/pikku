// Every colour the graph draws with is a CSS variable with a fallback, so a
// host theme can override it while a host that defines nothing still gets a
// complete, legible palette.

/** Host tokens the graph reads, each with the value used when the host has none. */
export const token = {
  foreground: 'var(--foreground, #172033)',
  muted: 'var(--muted-foreground, #6b7385)',
  border: 'var(--border, #d6dbe3)',
  card: 'var(--card, #ffffff)',
  ring: 'var(--pikku-graph-ring, var(--ring, #2748ee))',
  edge: 'var(--pikku-graph-edge, var(--muted-foreground, #6b7385))',
  dots: 'var(--pikku-graph-dots, var(--border, #d6dbe3))',
  background: 'var(--pikku-graph-background, var(--card, #ffffff))',
  mono: 'var(--font-mono, var(--theme-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace))',
  warnInk: 'var(--pikku-status-undo-ink, #8a4f00)',
  badInk: 'var(--pikku-status-compensation_failed, #b3262d)',
}

const accents: Record<string, string> = {
  workflow: 'var(--chart-5, #5f8a2e)',
  function: 'var(--chart-1, #0e7c86)',
  generic: 'var(--muted-foreground, #6b7385)',
  http: 'var(--chart-4, #a8621c)',
  queue: 'var(--chart-4, #a8621c)',
  cli: 'var(--chart-4, #a8621c)',
  mcp: 'var(--chart-4, #a8621c)',
  schedule: 'var(--chart-4, #a8621c)',
  trigger: 'var(--chart-4, #a8621c)',
  channel: 'var(--chart-4, #a8621c)',
  router: 'var(--chart-1, #0e7c86)',
  gray: 'var(--muted-foreground, #6b7385)',
}

/** The accent of a node kind: the bar on an unpainted tile, badges, chips. */
export const nodeColor = (key?: string): string =>
  `var(--pikku-node-${key ?? 'generic'}, ${accents[key ?? ''] ?? token.muted})`

/** Solid tile fill for each run state. A white icon sits on all of them. */
export const statusFill: Record<string, string> = {
  completed:
    'var(--pikku-status-completed, var(--pikku-status-succeeded, #2fae7a))',
  succeeded:
    'var(--pikku-status-completed, var(--pikku-status-succeeded, #2fae7a))',
  failed: 'var(--pikku-status-failed, #ef5d5d)',
  running: 'var(--pikku-status-running, #2748ee)',
  scheduled:
    'var(--pikku-status-scheduled, var(--pikku-status-running, #2748ee))',
  suspended: 'var(--pikku-status-suspended, #f29a2e)',
  compensating:
    'var(--pikku-status-compensating, var(--pikku-status-suspended, #f29a2e))',
  compensated:
    'var(--pikku-status-compensated, var(--pikku-status-suspended, #f29a2e))',
  compensation_failed: 'var(--pikku-status-compensation_failed, #b3262d)',
  cancelled: 'var(--pikku-status-cancelled, #5f6b82)',
}
