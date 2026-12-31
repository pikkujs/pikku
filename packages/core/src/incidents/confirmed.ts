import { ForbiddenError } from '../errors/index.js'
import type {
  ConfirmedIncidentInput,
  IncidentAccess,
  IncidentCommand,
  IncidentTool,
  IncidentToolConfirmation,
} from './contracts.js'
import type { IncidentManager } from './manager.js'
import type { IncidentState } from './store.js'

export const commandChecks = new WeakMap<
  IncidentCommand,
  {
    audit?: NonNullable<IncidentState['commands'][number]['confirmation']>
    recheck: () => Promise<void>
  }
>()

export const toolAccess = {
  requestInvestigation: 'investigations:request',
  declareIncident: 'incidents:declare',
  acknowledgeIncident: 'incidents:respond',
  escalateIncident: 'incidents:respond',
  resolveIncident: 'incidents:respond',
  requestFix: 'incidents:requestFix',
} as const satisfies Record<IncidentTool, IncidentAccess>

export async function applyConfirmation(
  manager: IncidentManager,
  tool: IncidentTool,
  input: ConfirmedIncidentInput,
  principalId: string,
  decision: IncidentToolConfirmation,
  reload: () => Promise<IncidentToolConfirmation | undefined>
) {
  const scope = manager.context()
  const now = Date.now()
  if (
    decision.principalId !== principalId ||
    decision.tool !== tool ||
    decision.id !== input.id ||
    decision.confirmationId !== input.confirmationId ||
    decision.organizationId !== scope.organizationId ||
    decision.projectId !== scope.projectId ||
    decision.stageId !== scope.stageId ||
    decision.tenantId !== scope.tenantId ||
    decision.type !== scope.type ||
    decision.subject !== scope.subject ||
    typeof decision.confirmedBy !== 'string' ||
    !decision.confirmedBy.trim() ||
    decision.confirmedBy.length > 512 ||
    !Number.isSafeInteger(decision.expectedVersion) ||
    decision.expectedVersion < 1 ||
    !Number.isSafeInteger(decision.confirmedAt) ||
    decision.confirmedAt < 0 ||
    decision.confirmedAt > now ||
    !Number.isSafeInteger(decision.expiresAt) ||
    decision.expiresAt <= now
  )
    throw new ForbiddenError('Incident confirmation denied')
  const command: IncidentCommand = {
    commandId: 'mcp:' + input.confirmationId,
    principalId,
    expectedVersion: decision.expectedVersion,
    reason: decision.reason,
  }
  const { confirmationId, confirmedBy, confirmedAt, expiresAt } = decision
  commandChecks.set(command, {
    audit: { tool, confirmationId, confirmedBy, confirmedAt, expiresAt },
    async recheck() {
      const latest = await reload()
      if (
        !latest ||
        expiresAt <= Date.now() ||
        Object.keys({ ...latest, ...decision }).some(
          (key) => Reflect.get(latest, key) !== Reflect.get(decision, key)
        )
      )
        throw new ForbiddenError('Incident confirmation denied')
    },
  })
  const { incidents, issues } = manager
  const execute = () => {
    switch (decision.tool) {
      case 'requestInvestigation':
        return issues.requestInvestigation(input.id, command)
      case 'declareIncident':
        return incidents.declare(input.id, command, decision.severity)
      case 'acknowledgeIncident':
        return incidents.acknowledge(input.id, command)
      case 'escalateIncident':
        return incidents.escalate(input.id, command, decision.severity)
      case 'resolveIncident':
        return incidents.resolve(input.id, command)
      case 'requestFix':
        return incidents.requestFix(input.id, command)
    }
  }
  const { id, version } = await execute()
  return { id, version }
}
