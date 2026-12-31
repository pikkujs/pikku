import {
  latencyWindow,
  recordLatencyWindow,
  usesLatencyHistory,
} from './windows.js'
import { commandChecks } from './confirmed.js'
import { BadRequestError, ConflictError } from '../errors/index.js'
import { decodeBase64UrlText, encodeBase64UrlText } from '../crypto-utils.js'
import { failureLookback, type IncidentRecoveryEvidence } from './telemetry.js'
import {
  defineIssue,
  findingKey,
  type IssueDefinition,
  type IssueReport,
  type IssueReportReceipt,
  type IssueSnapshot,
  type Deadline,
} from './domain.js'
import type {
  Incident,
  IncidentCommand,
  IncidentDecision,
  IncidentEvent,
  IncidentEventType,
  IncidentPolicies,
  IncidentQuery,
  IncidentScope,
  IncidentSubscription,
  IncidentWorkflowStart,
  IncidentWorkflowVersion,
  IncidentService,
  IncidentSeverity,
  IncidentThresholdRevision,
  Issue,
  IssueService,
  RecoveryCondition,
  TerminalOutcome,
} from './contracts.js'
import {
  defineIncidentPolicy,
  compileThresholds,
  validateRecovery,
  duration,
  evaluateWindows,
  recovered,
  severityOrder,
} from './policy.js'
import {
  emptyState,
  type IncidentState,
  type IncidentDelivery,
  type IncidentRejection,
  type DeliveryReceipt,
  type IncidentStore,
  type IncidentSink,
  type IncidentSinks,
} from './store.js'

export interface IncidentSettings {
  scope: IncidentScope
  subject: string
  type?: string
  policyVersion: string
  policies: IncidentPolicies
  thresholdRevisions?: readonly IncidentThresholdRevision[]
  defaultRecovery?: RecoveryCondition
  /** Maximum age of a newly reported outcome that may trigger a decision. Defaults to one minute. */
  failureLookbackMs?: number
  now?: () => number
  sinks?: IncidentSinks
  complete?: boolean
  baselineMs?: number
  latencyCoverage?: string
}
const id = () => crypto.randomUUID()
const requireText = (value: string) => {
  if (typeof value !== 'string' || !value.trim() || value.length > 512)
    throw new BadRequestError('Invalid incident identifier')
  return value
}
function page<K extends 'issues' | 'incidents'>(
  state: IncidentState,
  kind: K,
  { cursor, limit = 25 }: IncidentQuery = {}
) {
  const invalid = () => new BadRequestError('Invalid incident page')
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid()
  const activity = new Map<string, number>()
  for (const event of state.history) {
    if (event.event === 'issue.opened' || event.event === 'issue.reopened')
      continue
    const id = event.incidentId ?? event.issueId
    if (id) activity.set(id, Math.max(event.at, activity.get(id) ?? 0))
  }
  type Row = IncidentState[K][number]
  const rows: Row[] = state[kind]
  const position = (row: Row) => ({
    at: Math.max(
      activity.get(row.id) ?? 0,
      'lastSeen' in row
        ? row.lastSeen
        : (row.resolvedAt ?? row.acknowledgedAt ?? row.declaredAt),
      'episode' in row && row.state !== 'resolved' ? state.lastBreach : 0
    ),
    id: row.id,
  })
  type Position = ReturnType<typeof position>
  const compare = (a: Position, b: Position) =>
    b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const encode = ({ at, id }: Position) =>
    encodeBase64UrlText(JSON.stringify([state.scopeRef, kind, at, id]))
  let boundary: Position | undefined
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || cursor.length > 256) throw invalid()
    try {
      const [, , at, id] = JSON.parse(decodeBase64UrlText(cursor))
      const anchor = rows.find((row) => row.id === id)
      if (
        !anchor ||
        !Number.isSafeInteger(at) ||
        at < 0 ||
        at > position(anchor).at ||
        encode({ at, id }) !== cursor
      )
        throw invalid()
      boundary = { at, id }
    } catch {
      throw invalid()
    }
  }
  const ordered = rows
    .map((row) => ({ row, ...position(row) }))
    .filter((item) => !boundary || compare(item, boundary) > 0)
    .sort(compare)
  return {
    items: ordered.slice(0, limit).map((item) => item.row),
    ...(ordered.length > limit
      ? { nextCursor: encode(ordered[limit - 1]) }
      : {}),
  }
}
function outcomeIndex(samples: IncidentState['samples']) {
  const operations = new Map<string, IncidentState['samples'][number]>()
  const events = new Map<string, string>()
  const add = (sample: IncidentState['samples'][number]) => {
    operations.set(sample.operationId, sample)
    events.set(sample.eventId, sample.operationId)
    for (const id of sample.redeliveryIds ?? [])
      events.set(id, sample.operationId)
  }
  for (const sample of samples) add(sample)
  return { operations, events, add }
}
const active = (state: IncidentState) =>
  state.incidents.find((i) => i.state !== 'resolved')
function currentInvestigation(state: IncidentState, issueId: string) {
  for (let i = state.history.length - 1; i >= 0; i--) {
    const event = state.history[i]
    if (event.event === 'incident.declared') return
    if (event.issueId !== issueId) continue
    if (event.event !== 'investigation.requested') return
    if (
      event.principalId === 'system' &&
      state.decision.action !== 'investigate'
    )
      return
    return event.id
  }
}
function obsoleteDelivery(
  state: IncidentState,
  event: IncidentEvent,
  paging = false
) {
  const current = active(state)
  switch (event.event) {
    case 'investigation.requested':
      return (
        !!current ||
        !event.issueId ||
        state.issues.find((i) => i.id === event.issueId)?.state !== 'open' ||
        currentInvestigation(state, event.issueId) !== event.id
      )
    case 'fix.requested':
      return !current || event.incidentId !== current.id
    case 'incident.declared':
    case 'incident.escalated':
      return (
        !current ||
        event.incidentId !== current.id ||
        (paging &&
          (current.state !== 'open' || current.severity !== event.severity))
      )
    case 'incident.acknowledged':
      return (
        paging &&
        (!current ||
          event.incidentId !== current.id ||
          current.state !== 'acknowledged' ||
          current.severity !== event.severity)
      )
    default:
      return false
  }
}

const normalize = (cause: string) =>
  cause
    .slice(0, 512)
    .toLowerCase()
    .replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/g, '<uuid>')
    .replace(/"[^"]*"|'[^']*'/g, '<value>')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()

/** @example snippet: incidentManager */
export class IncidentManager {
  private readonly causes = new WeakMap<IncidentState, string>()
  private readonly key: string
  private readonly now: () => number
  private readonly settings: IncidentSettings
  private readonly failureLookbackMs: number
  private readonly thresholds?: ReturnType<typeof compileThresholds>
  readonly issues: IssueService
  readonly incidents: IncidentService

  constructor(
    private readonly store: IncidentStore,
    settings: IncidentSettings
  ) {
    const { organizationId, projectId, stageId, tenantId } = settings.scope
    for (const value of [
      organizationId,
      projectId,
      stageId,
      settings.subject,
      settings.policyVersion,
    ])
      requireText(value)
    if (tenantId !== undefined) requireText(tenantId)
    this.key = JSON.stringify(
      [
        organizationId,
        projectId,
        stageId,
        tenantId ?? null,
        settings.subject,
        settings.type ?? 'runtime.degraded',
      ].map((v) => (v === null ? v : requireText(v)))
    )
    this.failureLookbackMs = failureLookback(settings.failureLookbackMs)
    this.now = settings.now ?? Date.now
    this.settings = {
      ...settings,
      scope: { ...settings.scope },
      policies: structuredClone(settings.policies),
      defaultRecovery: structuredClone(settings.defaultRecovery),
    }
    if (settings.latencyCoverage !== undefined) {
      requireText(settings.latencyCoverage)
      if (settings.baselineMs !== undefined)
        throw new Error('Choose a single latency baseline source')
    }
    if (this.settings.defaultRecovery !== undefined)
      validateRecovery(this.settings.defaultRecovery)
    for (const p of Object.values(this.settings.policies))
      defineIncidentPolicy(p)
    if (settings.thresholdRevisions?.length)
      this.thresholds = compileThresholds(
        this.settings.policies,
        settings.thresholdRevisions
      )
    this.issues = {
      list: async (query) => page(await this.snapshot(), 'issues', query),
      get: async (id) =>
        (await this.snapshot()).issues.find((i) => i.id === id),
      report: this.report.bind(this),
      resolve: (id, cmd) => this.issueCommand('issue.resolved', id, cmd),
      ignore: (id, cmd, until) =>
        this.issueCommand('issue.ignored', id, cmd, until),
      requestInvestigation: (id, cmd) =>
        this.issueCommand('investigation.requested', id, cmd),
    }
    this.incidents = {
      list: async (query) => page(await this.snapshot(), 'incidents', query),
      get: async (id) =>
        (await this.snapshot()).incidents.find((i) => i.id === id),
      declare: (id, cmd, severity) =>
        this.command('incident.declared', id, cmd, severity),
      acknowledge: (id, cmd) => this.command('incident.acknowledged', id, cmd),
      resolve: (id, cmd) => this.command('incident.resolved', id, cmd),
      escalate: (id, cmd, severity) =>
        this.command('incident.escalated', id, cmd, severity),
      requestFix: (id, cmd) => this.command('fix.requested', id, cmd),
    }
  }

  context() {
    return {
      ...this.settings.scope,
      subject: this.settings.subject,
      type: this.settings.type ?? 'runtime.degraded',
    }
  }
  private async snapshot() {
    return (await this.store.read(this.key))?.state ?? emptyState()
  }
  private async update<T>(
    mutate: (state: IncidentState) => T,
    recheck?: () => Promise<void>
  ): Promise<T> {
    for (let attempt = 0; attempt < 32; attempt++) {
      const prior = await this.store.read(this.key)
      if (recheck) await recheck()
      const state = prior?.state ?? emptyState()
      this.causes.set(state, id())
      const result = mutate(state)
      if (await this.store.compareAndSet(this.key, prior?.revision ?? 0, state))
        return structuredClone(result)
      if (attempt > 2)
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(50, attempt * 2))
        )
    }
    throw new Error('Incident write contention')
  }

  private emit(
    state: IncidentState,
    event: IncidentEventType,
    record: Issue | Incident,
    cmd?: IncidentCommand
  ) {
    state.scopeRef ??= id()
    const value: IncidentEvent = {
      schemaVersion: 1,
      scopeRef: state.scopeRef,
      aggregateId: record.id,
      episode: 'episode' in record ? record.episode : null,
      policyVersion:
        'policyVersion' in record
          ? record.policyVersion
          : this.settings.policyVersion,
      causationId: this.causes.get(state)!,
      id: id(),
      event,
      type:
        'type' in record
          ? record.type
          : (this.settings.type ?? 'runtime.degraded'),
      subject: record.subject,
      version: record.version,
      at: this.now(),
      principalId: cmd?.principalId ?? 'system',
      reason: cmd?.reason ?? event,
      ...('severity' in record
        ? { incidentId: record.id, severity: record.severity }
        : { issueId: record.id }),
    }
    state.history.push(value)
    for (const destination of this.settings.sinks?.destinations(value) ?? []) {
      state.deliveries.push({
        id: id(),
        destination,
        event: value,
        ...(this.settings.sinks?.resolve(destination, value)?.paging && {
          paging: true,
        }),
        attempts: 0,
        nextAt: value.at,
        status: 'pending',
      })
    }
  }
  private declare(
    state: IncidentState,
    issueIds: string[],
    severity: IncidentSeverity,
    decision: IncidentDecision,
    cmd?: IncidentCommand
  ) {
    if (!severityOrder.includes(severity))
      throw new BadRequestError('Invalid severity')
    const current = active(state)
    state.lastBreach = this.now()
    for (const m of decision.matches) {
      const policy = this.settings.policies[m.policy]
      if (policy.rules.find((r) => r.id === m.rule)?.action === 'incident')
        state.recovery[m.policy] =
          policy.recovery ?? this.settings.defaultRecovery ?? null
    }
    if (current) {
      const links = [...new Set([...current.issueIds, ...issueIds])]
      if (links.length !== current.issueIds.length) current.version++
      current.issueIds = links
      current.recovery = 'unhealthy'
      if (
        severityOrder.indexOf(severity) >
        severityOrder.indexOf(current.severity)
      ) {
        current.state = 'open'
        delete current.acknowledgedAt
        current.version++
        current.severity = severity
        current.decision = decision
        this.emit(state, 'incident.escalated', current, cmd)
      }
      return current
    }
    const row: Incident = {
      id: id(),
      version: 1,
      subject: this.settings.subject,
      episode: state.incidents.length + 1,
      issueIds,
      severity,
      state: 'open',
      declaredAt: this.now(),
      recovery: 'unhealthy',
      policyVersion: this.settings.policyVersion,
      decision,
    }
    state.incidents.unshift(row)
    this.emit(state, 'incident.declared', row, cmd)
    return row
  }

  private decide(
    state: IncidentState,
    at: number,
    complete: boolean,
    read?: { since: number; facts: TerminalOutcome[] }
  ) {
    const latency =
      read &&
      this.settings.latencyCoverage &&
      Object.values(this.settings.policies).some((p) =>
        p.rules.some((r) => usesLatencyHistory(r.when))
      )
        ? latencyWindow(
            state.latency,
            this.settings.latencyCoverage,
            this.settings.policyVersion,
            read.facts,
            Math.max(read.since, state.closedThrough + 1),
            at,
            !!active(state)
          )
        : undefined
    const result = evaluateWindows(
      this.settings.policies,
      (read?.facts ?? state.samples).filter((s) => s.at > state.closedThrough),
      at,
      complete,
      this.settings.baselineMs,
      read && Math.max(read.since, state.closedThrough + 1),
      this.thresholds,
      latency
    )
    if (latency) {
      recordLatencyWindow(latency, result.degraded, !!active(state))
      state.latency = latency.history
    }
    const { decision } = result
    state.decision = decision
    if (
      latency &&
      !latency.fresh &&
      decision.matches.every((match) =>
        this.settings.policies[match.policy].rules.some(
          (rule) => rule.id === match.rule && usesLatencyHistory(rule.when)
        )
      )
    )
      return result
    const latencyBreach = decision.matches.some((m) =>
      this.settings.policies[m.policy].rules.some(
        (r) => r.id === m.rule && 'p95' in r.when
      )
    )
    if (latencyBreach) {
      let slow = state.issues.find((i) => i.type === 'runtime.latency')
      if (!slow) {
        slow = {
          id: id(),
          version: 1,
          type: 'runtime.latency',
          subject: this.settings.subject,
          cause: 'latency',
          state: 'open',
          firstSeen: at,
          lastSeen: at,
          occurrences: 1,
        }
        state.issues.unshift(slow)
        this.emit(state, 'issue.opened', slow)
      } else if (at > slow.lastSeen) {
        slow.lastSeen = at
        slow.version++
        slow.occurrences++
        if (slow.state === 'resolved') {
          slow.state = 'open'
          this.emit(state, 'issue.reopened', slow)
        }
      }
    }
    const issues = state.issues.filter((i) => i.state !== 'resolved')
    if (decision.severity && issues.length) {
      this.declare(
        state,
        issues.map((i) => i.id),
        decision.severity,
        decision
      )
    } else if (
      decision.action === 'investigate' &&
      !active(state) &&
      (state.lastInvestigation === undefined ||
        this.now() - state.lastInvestigation >= 1800000)
    ) {
      const issue = issues.find(
        (i) => !i.ignoredUntil || i.ignoredUntil <= this.now()
      )
      if (issue) {
        state.lastInvestigation = this.now()
        this.emit(state, 'investigation.requested', issue)
      }
    }
    return result
  }

  private finding(
    state: IncidentState,
    cause: string,
    at: number,
    severity?: IncidentSeverity
  ) {
    let issue = state.issues.find((i) => i.cause === cause)
    if (!issue) {
      issue = {
        id: id(),
        version: 1,
        type: this.settings.type!,
        subject: this.settings.subject,
        cause,
        state: 'open',
        firstSeen: at,
        lastSeen: at,
        occurrences: 1,
      }
      state.issues.unshift(issue)
      this.emit(state, 'issue.opened', issue)
    } else {
      issue.version++
      issue.occurrences++
      issue.firstSeen = Math.min(issue.firstSeen, at)
      issue.lastSeen = Math.max(issue.lastSeen, at)
      if (
        issue.state === 'resolved' ||
        (issue.ignoredUntil !== undefined && issue.ignoredUntil <= at)
      ) {
        issue.state = 'open'
        delete issue.ignoredUntil
        this.emit(state, 'issue.reopened', issue)
      }
    }
    if (severity)
      this.declare(state, [issue.id], severity, {
        action: 'incident',
        severity,
        matches: [],
      })
    return issue
  }

  private report(fact: TerminalOutcome): Promise<IncidentDecision>
  private report<T extends object>(
    definition: IssueDefinition<T>,
    input: IssueReport<NoInfer<T>>
  ): Promise<IssueReportReceipt>
  private async report<T extends object>(
    source: TerminalOutcome | IssueDefinition<T>,
    input?: IssueReport<T>
  ) {
    if (input === undefined) {
      if (!('outcome' in source)) throw new Error('Expected a domain finding')
      return this.reportBatch([source])
    }
    if (!this.settings.type || 'outcome' in source || !input)
      throw new Error('Expected a domain finding')
    const { eventId, occurredAt } = input
    requireText(eventId)
    const cause = await findingKey(defineIssue(source), input.data)
    return this.update<IssueReportReceipt>((state) => {
      if (state.obligation || state.samples.length)
        throw new Error('Incompatible incident source')
      const now = this.now()
      const cutoff = now - 86400000
      if (
        !Number.isSafeInteger(occurredAt) ||
        occurredAt < 0 ||
        occurredAt > now
      )
        throw new Error('Invalid finding time')
      if (occurredAt < cutoff) throw new Error('Finding outside retention')
      state.check ??= { at: -1, ids: [], healthy: {} }
      const check = state.check
      const reports = (check.reports ?? []).filter((r) => r.at >= cutoff)
      check.reports = reports
      const prior = reports.find((r) => r.id === eventId)
      if (prior) {
        if (prior.cause !== cause || prior.at !== occurredAt)
          throw new Error('Conflicting issue report')
        return prior.receipt
      }
      if (reports.length >= 4096)
        throw new Error('Issue report limit reached for this partition')
      const receipt: IssueReportReceipt =
        occurredAt < (check.completeThrough ?? check.at) ||
        occurredAt <= state.closedThrough
          ? { status: 'superseded' }
          : {
              status: 'accepted',
              issueId: this.finding(state, cause, occurredAt).id,
            }
      if (receipt.status === 'accepted') delete check.healthy[cause]
      reports.push({ id: eventId, at: occurredAt, cause, receipt })
      return receipt
    })
  }

  async reconcile<T extends object>(
    definition: IssueDefinition<T>,
    snapshot: IssueSnapshot<T>,
    severity?: IncidentSeverity
  ) {
    if (
      !this.settings.type ||
      snapshot.partition !== this.settings.subject ||
      snapshot.findings.length > 1000 ||
      typeof snapshot.complete !== 'boolean' ||
      !Number.isSafeInteger(snapshot.observedAt) ||
      snapshot.observedAt < 0 ||
      snapshot.observedAt > this.now()
    )
      throw new Error('Invalid issue snapshot')
    const { snapshotId, observedAt, complete } = snapshot
    requireText(snapshotId)
    const threshold = defineIssue(definition).recovery.healthyChecks ?? 2
    const keys = new Set(
      await Promise.all(
        snapshot.findings.map((data) => findingKey(definition, data))
      )
    )
    await this.update((state) => {
      if (state.obligation || state.samples.length)
        throw new Error('Incompatible incident source')
      const previous = state.check
      if (
        previous &&
        (previous.at >= observedAt || previous.ids.includes(snapshotId))
      )
        return
      const healthy: Record<string, number> = {}
      state.check = {
        at: observedAt,
        completeThrough: complete
          ? observedAt
          : (previous?.completeThrough ?? previous?.at ?? -1),
        reports: previous?.reports?.filter(
          (r) => r.at >= this.now() - 86400000
        ),
        ids: [snapshotId, ...(previous?.ids ?? []).slice(0, 255)],
        healthy,
      }
      for (const key of keys) this.finding(state, key, observedAt, severity)
      if (!complete) return
      const incident = active(state)
      const pending = new Set(incident?.issueIds)
      for (const issue of state.issues) {
        if (
          keys.has(issue.cause) ||
          (issue.state === 'resolved' && !pending.has(issue.id)) ||
          issue.lastSeen >= observedAt
        )
          continue
        healthy[issue.cause] = (previous?.healthy[issue.cause] ?? 0) + 1
        if (healthy[issue.cause] < threshold) continue
        pending.delete(issue.id)
        if (issue.state !== 'resolved') {
          issue.version++
          issue.state = 'resolved'
          this.emit(state, 'issue.resolved', issue)
        }
      }
      if (incident && pending.size === 0) {
        const closedThrough = Math.max(state.closedThrough, observedAt)
        this.close(state, incident)
        // The snapshot says nothing about what happened after it was taken.
        state.closedThrough = closedThrough
      }
    })
  }
  private checkDeadline(state: IncidentState) {
    const pending = state.obligation
    const deadline = pending?.deadline
    if (!pending || !deadline) return
    if (
      !pending.fired &&
      this.now() > deadline.dueAt &&
      (!pending.receipt || pending.receipt.at > deadline.dueAt)
    ) {
      pending.fired = true
      this.finding(state, 'deadline', deadline.dueAt, deadline.severity)
    }
    const incident = active(state)
    if (pending.fired && pending.receipt && incident)
      this.close(state, incident)
  }
  async expect(deadline: Deadline) {
    requireText(deadline.commandId)
    if (
      !this.settings.type ||
      !Number.isSafeInteger(deadline.dueAt) ||
      deadline.dueAt < 0 ||
      !severityOrder.includes(deadline.severity)
    )
      throw new Error('Invalid deadline')
    await this.update((state) => {
      if (state.check || state.samples.length)
        throw new Error('Incompatible incident source')
      const pending = (state.obligation ??= {})
      const old = pending.deadline
      if (
        old &&
        (old.commandId !== deadline.commandId ||
          old.severity !== deadline.severity ||
          old.dueAt !== deadline.dueAt)
      )
        throw new Error('Conflicting deadline generation')
      pending.deadline = { ...deadline }
      this.checkDeadline(state)
    })
  }
  async fulfil(commandId: string) {
    requireText(commandId)
    await this.update((state) => {
      if (!this.settings.type || state.check || state.samples.length)
        throw new Error('Incompatible incident source')
      const pending = (state.obligation ??= {})
      pending.receipt ??= { commandId, at: this.now() }
      this.checkDeadline(state)
    })
  }
  async expire() {
    const obligation = (await this.snapshot()).obligation
    if (
      !obligation?.deadline ||
      obligation.fired ||
      obligation.receipt ||
      this.now() <= obligation.deadline.dueAt
    )
      return
    await this.update((state) => this.checkDeadline(state))
  }

  async reportBatch(facts: readonly TerminalOutcome[]) {
    const now = this.now()
    if (facts.length > 1000)
      throw new Error('Incident batch exceeds 1000 outcomes')
    const ordered = [...facts].sort(
      (a, b) =>
        a.at - b.at ||
        (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0)
    )
    return this.update((state) => {
      if (state.check || state.obligation)
        throw new Error('Incompatible incident source')
      const cutoff = now - 86400000
      state.samples = state.samples.filter((s) => s.at >= cutoff)
      const index = outcomeIndex(state.samples)
      for (let i = 0; i < ordered.length;) {
        const at = ordered[i].at
        let changed = false
        do {
          if (this.record(state, index, ordered[i++], now, cutoff))
            changed = true
        } while (i < ordered.length && ordered[i].at === at)
        if (!changed || now - at > this.failureLookbackMs) continue
        const ends = new Set(
          state.samples.filter((s) => s.at >= at).map((s) => s.at)
        )
        for (const end of [...ends].sort((a, b) => a - b))
          this.decide(state, end, !!this.settings.complete)
      }
      return state.decision
    })
  }
  private record(
    state: IncidentState,
    index: ReturnType<typeof outcomeIndex>,
    fact: TerminalOutcome,
    now: number,
    cutoff: number
  ) {
    requireText(fact.eventId)
    requireText(fact.operationId)
    if (
      !Number.isSafeInteger(fact.at) ||
      fact.at < 0 ||
      fact.at > now ||
      (fact.durationMs !== undefined &&
        (!Number.isFinite(fact.durationMs) || fact.durationMs < 0)) ||
      !['success', 'fault'].includes(fact.outcome)
    )
      throw new Error('Invalid terminal outcome')
    if (fact.at < cutoff) throw new Error('Outcome outside retention')
    const operation = index.events.get(fact.eventId)
    if (operation !== undefined && operation !== fact.operationId)
      throw new Error('Conflicting terminal outcome')
    const old = index.operations.get(fact.operationId)
    if (old) {
      if (
        old.at !== fact.at ||
        old.outcome !== fact.outcome ||
        old.durationMs !== fact.durationMs
      )
        throw new Error('Conflicting terminal outcome')
      if (operation === undefined) {
        const ids = (old.redeliveryIds ??= [])
        ids.push(fact.eventId)
        index.events.set(fact.eventId, fact.operationId)
      }
      return false
    }
    const cause = normalize(fact.cause ?? 'error')
    const sample = {
      eventId: fact.eventId,
      operationId: fact.operationId,
      outcome: fact.outcome,
      at: fact.at,
      durationMs: fact.durationMs,
    }
    state.samples.push(sample)
    index.add(sample)
    if (fact.at <= state.closedThrough) return false
    if (fact.outcome === 'fault') {
      let issue = state.issues.find(
        (i) => i.type !== 'runtime.latency' && i.cause === cause
      )
      if (!issue) {
        issue = {
          id: id(),
          version: 1,
          subject: this.settings.subject,
          type: this.settings.type ?? 'runtime.fault',
          state: 'open',
          cause,
          firstSeen: fact.at,
          lastSeen: fact.at,
          occurrences: 1,
        }
        state.issues.unshift(issue)
        this.emit(state, 'issue.opened', issue)
      } else {
        issue.version++
        issue.occurrences++
        issue.firstSeen = Math.min(issue.firstSeen, fact.at)
        issue.lastSeen = Math.max(issue.lastSeen, fact.at)
        if (
          issue.state === 'resolved' ||
          (issue.ignoredUntil !== undefined && issue.ignoredUntil <= now)
        ) {
          issue.state = 'open'
          delete issue.ignoredUntil
          this.emit(state, 'issue.reopened', issue)
        }
      }
      if (issue.lastSeen === fact.at && fact.evidenceId)
        issue.evidenceId = requireText(fact.evidenceId)
    }
    return true
  }

  private close(
    state: IncidentState,
    incident: Incident,
    cmd?: IncidentCommand
  ) {
    incident.state = 'resolved'
    incident.version++
    incident.resolvedAt = this.now()
    incident.recovery = cmd ? 'unknown' : 'verified'
    state.closedThrough = incident.resolvedAt
    state.recovery = {}
    if (state.latency) {
      state.latency.recent = []
      delete state.latency.frozenMs
      delete state.latency.baselineMs
    }
    this.emit(state, 'incident.resolved', incident, cmd)
    if (!cmd)
      for (const issue of state.issues) {
        if (
          incident.issueIds.includes(issue.id) &&
          issue.state !== 'resolved'
        ) {
          issue.state = 'resolved'
          issue.version++
          this.emit(state, 'issue.resolved', issue)
        }
      }
  }

  async advance(watermark: number, complete: boolean) {
    return this.checkRecovery(watermark, complete)
  }

  /** Evaluate covered HTTP windows and verify recovery against a bounded store read. */
  async advanceFromTelemetry(evidence: IncidentRecoveryEvidence) {
    const { scope } = this.settings
    if (
      scope.projectId !== evidence.scope.project ||
      scope.stageId !== evidence.scope.stage ||
      !Number.isSafeInteger(evidence.since) ||
      evidence.since < 0 ||
      evidence.since >= evidence.until
    )
      throw new Error('Invalid recovery scope or window')
    const group = evidence.groups.find(
      (g) =>
        g.subject === this.settings.subject && g.tenantId === scope.tenantId
    )
    return this.checkRecovery(evidence.until, true, {
      since: evidence.since,
      facts: group?.facts ?? [],
    })
  }

  private async checkRecovery(
    watermark: number,
    complete: boolean,
    read?: { since: number; facts: TerminalOutcome[] }
  ) {
    if (
      !Number.isSafeInteger(watermark) ||
      watermark < 0 ||
      watermark > this.now()
    )
      throw new Error('Invalid watermark')
    return this.update((state) => {
      if (state.check || state.obligation)
        throw new Error('Incompatible incident source')
      if (watermark < (state.watermark ?? -1)) return
      state.watermark = watermark
      const incident = active(state)
      if (!complete) {
        if (incident) incident.recovery = 'unknown'
        return
      }
      if (read) {
        if (watermark <= state.closedThrough || this.now() - watermark > 60000)
          return
        const seen = new Map(state.samples.map((s) => [s.operationId, s]))
        const facts = new Map(read.facts.map((s) => [s.operationId, s]))
        const same = (s: TerminalOutcome, other?: TerminalOutcome) =>
          s.at === other?.at &&
          s.outcome === other.outcome &&
          s.durationMs === other.durationMs &&
          s.eventId === other.eventId
        if (
          facts.size !== read.facts.length ||
          read.facts.some(
            (s) =>
              s.outcome === 'fault' &&
              s.at < watermark &&
              s.at >= read.since &&
              !same(s, seen.get(s.operationId))
          ) ||
          state.samples.some(
            (s) =>
              s.at >= read.since &&
              s.at < watermark &&
              !same(s, facts.get(s.operationId))
          )
        ) {
          if (incident) incident.recovery = 'unknown'
          return
        }
      }
      const { decision, incomplete } = this.decide(state, watermark, true, read)
      if (!incident || decision.action === 'incident') return
      if (
        incomplete ||
        (read &&
          (read.facts.some((s) => s.outcome === 'fault' && s.at >= watermark) ||
            state.samples.some((s) => s.at >= watermark)))
      ) {
        incident.recovery = 'unknown'
        return
      }
      const checks = Object.values(state.recovery)
      if (!checks.length || checks.some((c) => !c)) return
      try {
        for (const check of checks) if (check) validateRecovery(check)
      } catch {
        incident.recovery = 'unknown'
        return
      }
      if (state.samples.some((s) => s.at > watermark)) return
      const samples = read?.facts ?? state.samples
      if (
        read &&
        checks.some((check) => {
          if (!check) return true
          const width = duration(check.within)
          const end = watermark - (watermark % width)
          return (
            end - width < read.since ||
            !samples.some((s) => s.at >= end - width && s.at < end)
          )
        })
      ) {
        incident.recovery = 'unknown'
        return
      }
      incident.recovery = 'verifying'
      if (
        checks.every(
          (r) =>
            r &&
            !state.samples.some(
              (s) =>
                s.outcome === 'fault' &&
                s.at >= watermark - (watermark % duration(r.within))
            ) &&
            recovered(
              r,
              samples,
              Math.max(state.lastBreach, read?.since ?? 0),
              watermark
            )
        )
      ) {
        this.close(state, incident)
        state.closedThrough = read ? watermark - 1 : watermark
        if (read)
          incident.verifiedWindow = { since: read.since, until: watermark }
      }
    })
  }

  private execute<T extends Incident | Issue>(
    event: IncidentEventType,
    id: string,
    cmd: IncidentCommand,
    extra: unknown,
    run: (state: IncidentState) => T
  ) {
    const review = commandChecks.get(cmd)
    const confirmation = review?.audit
    const payload = JSON.stringify([
      event,
      id,
      cmd.principalId,
      cmd.expectedVersion,
      cmd.reason,
      extra,
      ...(confirmation ? [confirmation] : []),
    ])
    return this.update((state) => {
      requireText(cmd.commandId)
      requireText(cmd.principalId)
      requireText(cmd.reason)
      const prior = state.commands.find((c) => c.id === cmd.commandId)
      if (prior) {
        if (payload !== prior.payload)
          throw new ConflictError('Conflicting command')
        return prior.result as T
      }
      const result = run(state)
      state.commands.push({
        id: cmd.commandId,
        ...(confirmation ? { confirmation } : {}),
        causationId: this.causes.get(state),
        payload,
        result: structuredClone(result),
      })
      return result
    }, review?.recheck)
  }
  private issueCommand(
    event: IncidentEventType,
    id: string,
    cmd: IncidentCommand,
    until?: number
  ) {
    return this.execute(event, id, cmd, until, (state) => {
      const row = state.issues.find((i) => i.id === id)
      if (
        !row ||
        row.version !== cmd.expectedVersion ||
        row.state === 'resolved'
      )
        throw new ConflictError('Issue missing or changed')
      if (event === 'investigation.requested') {
        if (row.state !== 'open' || active(state))
          throw new ConflictError('Issue unavailable for investigation')
        if (currentInvestigation(state, id)) return row
        state.lastInvestigation = this.now()
      } else if (event === 'issue.ignored') {
        if (!until || !Number.isSafeInteger(until) || until <= this.now())
          throw new BadRequestError('Invalid ignore expiry')
        row.state = 'ignored'
        row.ignoredUntil = until
      } else if (event === 'issue.resolved') row.state = 'resolved'
      row.version++
      this.emit(state, event, row, cmd)
      return row
    })
  }
  private command(
    event: IncidentEventType,
    id: string,
    cmd: IncidentCommand,
    severity?: IncidentSeverity
  ) {
    return this.execute(event, id, cmd, severity, (state) => {
      if (event === 'incident.declared') {
        const issue = state.issues.find((i) => i.id === id)
        if (
          !issue ||
          issue.version !== cmd.expectedVersion ||
          issue.state === 'resolved'
        )
          throw new ConflictError('Issue missing or changed')
        return this.declare(
          state,
          [id],
          severity!,
          { action: 'incident', severity, matches: [] },
          cmd
        )
      }
      const row = active(state)
      if (!row || row.id !== id || row.version !== cmd.expectedVersion)
        throw new ConflictError('Incident missing or changed')
      if (event === 'incident.resolved') {
        this.close(state, row, cmd)
        return row
      }
      if (event === 'incident.escalated') {
        if (
          !severity ||
          severityOrder.indexOf(severity) <= severityOrder.indexOf(row.severity)
        )
          throw new ConflictError('Expected higher severity')
        return this.declare(
          state,
          row.issueIds,
          severity,
          { action: 'incident', severity, matches: [] },
          cmd
        )
      }
      if (event === 'incident.acknowledged') {
        if (row.state !== 'open')
          throw new ConflictError('Already acknowledged')
        row.state = 'acknowledged'
        row.acknowledgedAt = this.now()
      }
      if (
        event === 'fix.requested' &&
        state.history.some((e) => e.incidentId === id && e.event === event)
      )
        return row
      row.version++
      this.emit(state, event, row, cmd)
      return row
    })
  }
  async inbox() {
    return (await this.snapshot()).incidents.filter(
      (i) => i.state !== 'resolved'
    )
  }
  async history() {
    return (await this.snapshot()).history
  }
  async deliveries() {
    return (await this.snapshot()).deliveries
  }
  async due() {
    const seen = new Set<string>()
    return (await this.deliveries())
      .filter((job) => {
        if (
          job.status === 'failed' ||
          job.destination.startsWith('pikku:workflow:') ||
          seen.has(job.destination)
        )
          return false
        seen.add(job.destination)
        return job.nextAt <= this.now()
      })
      .map((job) => job.id)
  }
  async deliveryHistory() {
    return (await this.snapshot()).receipts ?? []
  }
  private receipt(
    state: IncidentState,
    job: IncidentDelivery,
    status: DeliveryReceipt['status'],
    meta?: {
      principalId?: string
      reason?: string
      reference?: string
      retryNotBefore?: number
    }
  ) {
    ;(state.receipts ??= []).push({
      deliveryId: job.id,
      eventId: job.event.id,
      destination: job.destination,
      ...(job.workflow && { workflow: job.workflow }),
      status,
      at: this.now(),
      ...meta,
    })
  }
  async retry(
    deliveryId: string,
    review?: { principalId: string; reason: string }
  ) {
    return this.update((state) => {
      const delivery = state.deliveries.find((job) => job.id === deliveryId)
      if (delivery?.status !== 'failed')
        throw new Error('Expected failed delivery')
      if (delivery.ambiguous && !review)
        throw new Error('Confirm the provider outcome before retrying')
      this.receipt(
        state,
        delivery,
        'replayed',
        review
          ? {
              principalId: requireText(review.principalId),
              reason: requireText(review.reason),
            }
          : undefined
      )
      if (review) delete delivery.sentIdempotently
      delete delivery.ambiguous
      delivery.status = 'pending'
      delivery.attempts = 0
      delivery.nextAt = Math.max(this.now(), delivery.retryNotBefore ?? 0)
    })
  }
  async offerWorkflow(
    name: string,
    filter: IncidentSubscription,
    { since, workflow }: { since: number; workflow: IncidentWorkflowVersion }
  ) {
    const destination = 'pikku:workflow:' + requireText(name)
    const find = (state: IncidentState) => {
      const match = (event: IncidentEvent) =>
        event.schemaVersion === 1 &&
        event.at >= since &&
        event.type === filter.type &&
        event.event === filter.event
      const pending = state.deliveries.find(
        (job) => job.destination === destination && job.status !== 'failed'
      )
      if (pending) {
        if (pending.status === 'leased' && pending.nextAt > this.now())
          return {}
        if (
          !match(pending.event) ||
          obsoleteDelivery(state, pending.event) ||
          pending.workflow?.name !== workflow.name ||
          pending.workflow.graphHash !== workflow.graphHash
        )
          return { stale: pending }
        return { id: pending.nextAt <= this.now() ? pending.id : undefined }
      }
      const seen = new Set(
        state.receipts
          ?.filter((r) => r.destination === destination)
          .map((r) => r.eventId)
      )
      return {
        event: state.history.find(
          (e) => match(e) && !seen.has(e.id) && !obsoleteDelivery(state, e)
        ),
      }
    }
    const candidate = find(await this.snapshot())
    if (!candidate.event && !candidate.stale) return candidate.id
    return this.update((state) => {
      let next = find(state)
      if (next.stale) {
        this.receipt(state, next.stale, 'obsolete')
        state.deliveries = state.deliveries.filter((d) => d !== next.stale)
        next = find(state)
      }
      if (!next.event) return next.id
      const job = {
        id: id(),
        destination,
        event: next.event,
        workflow: {
          name: requireText(workflow.name),
          graphHash: requireText(workflow.graphHash),
        },
        attempts: 0,
        nextAt: this.now(),
        status: 'pending' as const,
      }
      state.deliveries.push(job)
      return job.id
    })
  }
  async workflowEvent(name: string, assignmentId: string, read: boolean) {
    const state = await this.snapshot()
    const destination = 'pikku:workflow:' + requireText(name)
    const job = state.deliveries.find(
      (d) => d.destination === destination && d.id === assignmentId
    )
    if (
      job &&
      (!read ||
        (job.sentIdempotently &&
          !job.ambiguous &&
          !obsoleteDelivery(state, job.event)))
    )
      return { event: job.event, workflow: job.workflow }
    const receipt = state.receipts?.find(
      (r) =>
        r.destination === destination &&
        r.deliveryId === assignmentId &&
        r.status === 'delivered'
    )
    if (receipt) {
      const event = state.history.find((e) => e.id === receipt.eventId)
      if (event && !obsoleteDelivery(state, event))
        return { event, workflow: receipt.workflow }
    }
  }
  async handoff(
    name: string,
    assignmentId: string,
    start: IncidentWorkflowStart
  ) {
    const destination = 'pikku:workflow:' + requireText(name)
    const assignment = await this.workflowEvent(name, assignmentId, false)
    const expectedWorkflow = assignment?.workflow
    if (!expectedWorkflow) return
    const lease = await this.claimJob(assignmentId, destination)
    if (lease)
      await this.dispatchJob(assignmentId, lease, {
        id: destination,
        idempotent: true,
        async write() {
          const { runId } = await start(
            { assignmentId },
            {
              runId: assignmentId,
              expectedWorkflow,
              wire: { type: 'trigger', id: name },
            }
          )
          return { reference: runId }
        },
      })
  }
  async claim(deliveryId: string) {
    return this.claimJob(deliveryId)
  }
  private async claimJob(deliveryId: string, workflow?: string) {
    return this.update((state) => {
      const job = state.deliveries.find((job) => job.id === deliveryId)
      if (!job || job.status === 'failed' || job.nextAt > this.now()) return ''
      if (
        workflow
          ? workflow !== job.destination
          : job.destination.startsWith('pikku:workflow:')
      )
        return ''
      const first = state.deliveries.find(
        (d) => d.destination === job.destination && d.status !== 'failed'
      )
      if (first?.id !== deliveryId) return ''
      if (job.sending && job.sentIdempotently !== true) {
        job.status = 'failed'
        job.ambiguous = true
        delete job.sending
        delete job.lease
        this.receipt(state, job, 'ambiguous')
        return ''
      }
      delete job.sending
      delete job.retryNotBefore
      job.lease = id()
      job.nextAt = this.now() + 60000
      job.status = 'leased'
      return job.lease
    })
  }
  async dispatch(deliveryId: string, lease: string) {
    return this.dispatchJob(deliveryId, lease)
  }
  private async dispatchJob(
    deliveryId: string,
    lease: string,
    workflow?: IncidentSink
  ) {
    if (!lease) return
    const work = await this.update((state) => {
      const job = state.deliveries.find(
        (j) => j.id === deliveryId && j.status === 'leased' && j.lease === lease
      )
      if (!job || job.sending || job.nextAt <= this.now()) return
      if (
        workflow
          ? workflow.id !== job.destination
          : job.destination.startsWith('pikku:workflow:')
      )
        return
      const event = job.event
      const sink =
        workflow ?? this.settings.sinks?.resolve(job.destination, event)
      const obsolete = obsoleteDelivery(
        state,
        event,
        job.paging || sink?.paging
      )
      if (!obsolete && sink) {
        if (job.sentIdempotently && sink.idempotent !== true) {
          job.status = 'failed'
          job.ambiguous = true
          delete job.lease
          this.receipt(state, job, 'ambiguous')
          return
        }
        job.sending = true
        job.sentIdempotently = sink.idempotent === true
      }
      return { job, obsolete }
    })
    if (!work) return
    const { job, obsolete } = work
    const event = job.event
    let reference: string | undefined
    let ambiguous = false
    let rejection: IncidentRejection | undefined
    let success = obsolete
    if (!obsolete) {
      const sink =
        workflow ?? this.settings.sinks?.resolve(job.destination, event)
      if (sink) {
        try {
          const receipt = await sink.write(event, job.id)
          if (
            receipt !== undefined &&
            (!receipt || typeof receipt !== 'object')
          )
            throw new Error('Invalid incident receipt')
          if (receipt && 'status' in receipt) {
            if (
              receipt.status !== 'rejected' ||
              typeof receipt.retryable !== 'boolean' ||
              'reference' in receipt
            )
              throw new Error('Invalid incident rejection')
            const wait = receipt.retryable ? receipt.retryAfterMs : undefined
            if (
              wait !== undefined &&
              (!Number.isSafeInteger(wait) ||
                wait < 0 ||
                !Number.isSafeInteger(this.now() + wait))
            )
              throw new Error('Invalid retry interval')
            rejection = receipt.retryable
              ? { status: 'rejected', retryable: true, retryAfterMs: wait }
              : { status: 'rejected', retryable: false }
          } else {
            if (workflow && receipt?.reference !== job.id) {
              ambiguous = true
            } else {
              if (receipt) reference = requireText(receipt.reference)
              success = true
            }
          }
        } catch {
          ambiguous = job.sentIdempotently !== true
          success = false
        }
      }
    }
    await this.update((state) => {
      const current = state.deliveries.find(
        (d) => d.id === deliveryId && d.lease === lease
      )
      if (!current) return
      delete current.sending
      delete current.lease
      if (success) {
        this.receipt(state, current, obsolete ? 'obsolete' : 'delivered', {
          reference,
        })
        state.deliveries = state.deliveries.filter((d) => d.id !== deliveryId)
      } else if (ambiguous) {
        current.status = 'failed'
        current.ambiguous = true
        this.receipt(state, current, 'ambiguous')
      } else {
        const attempt = current.attempts++
        const delay =
          rejection?.retryable === false
            ? undefined
            : [5000, 30000, 120000, 600000][attempt]
        const now = this.now()
        if (rejection?.retryable && rejection.retryAfterMs !== undefined)
          current.retryNotBefore = now + rejection.retryAfterMs
        const jitter =
          rejection && delay ? Math.floor((Math.random() * delay) / 5) : 0
        current.status = delay === undefined ? 'failed' : 'pending'
        this.receipt(
          state,
          current,
          delay === undefined ? 'failed' : 'retry',
          current.retryNotBefore !== undefined
            ? { retryNotBefore: current.retryNotBefore }
            : undefined
        )
        current.nextAt = Math.min(
          Number.MAX_SAFE_INTEGER,
          Math.max(now + (delay ?? 0), current.retryNotBefore ?? 0) + jitter
        )
      }
    })
  }
  async flush() {
    const jobs = await this.due()
    await Promise.all(
      jobs.map(async (job) => {
        const lease = await this.claim(job)
        if (lease) await this.dispatch(job, lease)
      })
    )
  }
}
