// knowledge: decisions/a-scenario-graph-from-an-older-inspector-is-held-back-not-run.md

type ScenarioGraphNode = {
  rpcName?: unknown
  flow?: unknown
  scenarioStepPhase?: unknown
  stepName?: unknown
}

/** The nodes of a scenario graph that are scenario calls compiled as plain RPC steps. */
export const scenarioNodesCompiledAsRpc = (
  meta: { nodes?: Record<string, ScenarioGraphNode> } | undefined
): string[] =>
  Object.entries(meta?.nodes ?? {})
    .filter(
      ([, node]) =>
        node.scenarioStepPhase !== undefined ||
        (typeof node.rpcName === 'string' && node.flow === undefined)
    )
    .map(([id, node]) =>
      typeof node.stepName === 'string' ? node.stepName : id
    )

export const staleScenarioGraphReason = (nodes: string[]): string =>
  `its compiled graph is from an older inspector: ${nodes
    .map((n) => `'${n}'`)
    .join(', ')} would run as internal RPC steps, not scenario steps. ` +
  `Regenerate with \`pikku all\` on the current inspector. With PIKKU_INSPECTOR=go, ` +
  `@pikku/inspector-go uses prebuilt/<platform> before a newer bin/ build: delete the stale prebuilt or set PIKKU_INSPECTOR_GO_BIN.`
