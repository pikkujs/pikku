import type {
  IncidentDuration,
  IncidentPolicy,
  IncidentPolicies,
  IncidentDecision,
  IncidentThreshold,
  IncidentThresholdRevision,
  IncidentCondition,
  OutcomeSample,
  RecoveryCondition,
} from './contracts.js'

export const severityOrder = ['warning', 'high', 'critical'] as const
export function duration(value: IncidentDuration) {
  if (typeof value !== 'string') throw new Error('Invalid incident duration')
  const match = /^([1-9]\d{0,5})([smh])$/.exec(value)
  if (!match) throw new Error('Invalid incident duration')
  const ms =
    Number(match[1]) *
    (match[2] === 'h' ? 3600000 : match[2] === 'm' ? 60000 : 1000)
  if (ms > 86400000) throw new Error('Incident window exceeds 24h')
  return ms
}
function count(n: number) {
  if (!Number.isSafeInteger(n) || n < 1)
    throw new Error('Expected a positive sample count')
}
function rate(n: number) {
  const scaled = n * 10000
  if (
    !Number.isFinite(n) ||
    n < 0.0001 ||
    n > 1 ||
    Math.abs(scaled - Math.round(scaled)) > 1e-8
  )
    throw new Error('Expected a rate in (0,1] with basis-point precision')
}
function windowSize(when: { within: IncidentDuration; consecutive?: number }) {
  const size = duration(when.within)
  const n = when.consecutive === undefined ? 1 : when.consecutive
  count(n)
  if (n > 60 || n * size > 86400000)
    throw new Error('Unbounded incident window')
  return size
}

function fields(value: object, allowed: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected an incident policy object')
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key))
      throw new Error('Unexpected incident policy field: ' + key)
  }
}

export function validateRecovery(check: RecoveryCondition) {
  fields(check, [
    'within',
    'consecutive',
    'minRequests',
    'errorRateBelow',
    'p95Below',
  ])
  windowSize(check)
  count(check.consecutive)
  count(check.minRequests)
  rate(check.errorRateBelow)
  if (check.p95Below !== undefined) duration(check.p95Below)
}

/** @example snippet: incidentPolicy */
export function defineIncidentPolicy<const P extends IncidentPolicy>(
  policy: P
): P {
  fields(policy, ['name', 'description', 'rules', 'recovery'])
  if (
    typeof policy.name !== 'string' ||
    !policy.name.trim() ||
    typeof policy.description !== 'string' ||
    !policy.description.trim() ||
    !Array.isArray(policy.rules) ||
    !policy.rules.length ||
    policy.rules.length > 64
  )
    throw new Error('Invalid incident policy')
  const ids = new Set<string>()
  for (const rule of policy.rules) {
    fields(
      rule,
      rule.action === 'incident'
        ? ['id', 'action', 'severity', 'when']
        : ['id', 'action', 'when']
    )
    if (
      typeof rule.id !== 'string' ||
      !/^[a-zA-Z][\w.-]{0,80}$/.test(rule.id) ||
      ids.has(rule.id)
    )
      throw new Error('Invalid or duplicate incident rule')
    ids.add(rule.id)
    if (
      rule.action === 'incident'
        ? !severityOrder.includes(rule.severity)
        : rule.action !== 'investigate'
    )
      throw new Error('Invalid incident action')
    const w = rule.when
    windowSize(w)
    if (
      ['errors', 'errorRate', 'p95'].filter((k) => Object.hasOwn(w, k))
        .length !== 1
    )
      throw new Error('Expected one condition')
    if ('errors' in w) {
      fields(w, ['within', 'consecutive', 'errors'])
      count(w.errors)
    } else {
      count(w.minRequests)
      if ('errorRate' in w) {
        fields(w, ['within', 'consecutive', 'errorRate', 'minRequests'])
        rate(w.errorRate)
      } else {
        fields(w, [
          'within',
          'consecutive',
          'p95',
          'minRequests',
          'baselineMultiple',
        ])
        duration(w.p95)
        if (
          w.baselineMultiple !== undefined &&
          (!Number.isFinite(w.baselineMultiple) || w.baselineMultiple < 1)
        )
          throw new Error('Invalid baseline multiple')
      }
    }
  }
  if (policy.recovery !== undefined) validateRecovery(policy.recovery)
  return policy
}

export function applyIncidentThreshold(
  policies: IncidentPolicies,
  change: IncidentThreshold
): IncidentPolicies {
  const { policy, rule, metric, threshold } = change
  const definition = Object.hasOwn(policies, policy)
    ? policies[policy]
    : undefined
  const current = definition?.rules.find((r) => r.id === rule)
  if (!current || !definition) throw new Error('Unknown policy or rule')
  const when = { ...current.when }
  if (metric === 'errors' && 'errors' in when) when.errors = threshold
  else if (metric === 'errorRate' && 'errorRate' in when)
    when.errorRate = threshold
  else if (
    metric === 'p95Ms' &&
    'p95' in when &&
    Number.isSafeInteger(threshold) &&
    threshold % 1000 === 0
  )
    when.p95 = `${threshold / 1000}s`
  else throw new Error('Threshold does not match the rule metric or precision')
  const updated = defineIncidentPolicy({
    ...definition,
    rules: definition.rules.map((r) => (r.id === rule ? { ...r, when } : r)),
  })
  return { ...policies, [policy]: updated }
}

type Amendment = {
  version: string
  effectiveAt: number
  when: IncidentCondition
}
export function compileThresholds(
  policies: IncidentPolicies,
  revisions: readonly IncidentThresholdRevision[]
) {
  const byRule = new Map<string, Amendment[]>()
  const versions = new Set<string>()
  for (const entry of revisions) {
    const { policy, rule, version, effectiveAt } = entry
    const key = JSON.stringify([policy, rule])
    const amendments = byRule.get(key) ?? []
    if (
      typeof version !== 'string' ||
      !version.trim() ||
      version.length > 512 ||
      versions.has(version) ||
      !Number.isSafeInteger(effectiveAt) ||
      effectiveAt < 0 ||
      effectiveAt <= (amendments[0]?.effectiveAt ?? -1)
    )
      throw new Error('Invalid threshold revision')
    const updated = applyIncidentThreshold(policies, entry)
    const when = updated[policy].rules.find((r) => r.id === rule)!.when
    amendments.unshift({ version, effectiveAt, when })
    byRule.set(key, amendments)
    versions.add(version)
  }
  return byRule
}

function applicableThreshold(
  amendments: Amendment[],
  samples: readonly OutcomeSample[],
  end: number,
  width: number,
  exclusive: boolean
) {
  let latest = -1
  const { when } = amendments[0]
  for (const sample of samples) {
    if ('errors' in when && sample.outcome !== 'fault') continue
    if ('p95' in when && sample.outcome !== 'success') continue
    if (
      exclusive
        ? sample.at >= end || sample.at < end - width
        : sample.at > end || sample.at <= end - width
    )
      continue
    latest = Math.max(latest, sample.at)
  }
  return amendments.find((entry) => entry.effectiveAt <= latest)
}

function facts(
  samples: readonly OutcomeSample[],
  end: number,
  width: number,
  aligned: boolean
) {
  const values = samples.filter((s) =>
    aligned
      ? s.at >= end - width && s.at < end
      : s.at > end - width && s.at <= end
  )
  const success = values.filter((s) => s.outcome === 'success')
  const durations = success
    .map((s) => s.durationMs)
    .filter((v): v is number => v !== undefined && Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b)
  const p95Ms =
    durations.length === success.length
      ? durations[Math.ceil(success.length * 0.95) - 1]
      : undefined
  return {
    faults: values.length - success.length,
    requests: values.length,
    p95Ms,
    windowMs: width,
  }
}

/** @example snippet: incidentPolicy */
export function evaluateIncidents(
  policies: IncidentPolicies,
  samples: readonly OutcomeSample[],
  asOf: number,
  complete: boolean,
  baselineMs?: number
): IncidentDecision {
  for (const policy of Object.values(policies)) defineIncidentPolicy(policy)
  return evaluateWindows(policies, samples, asOf, complete, baselineMs).decision
}

export function evaluateWindows(
  policies: IncidentPolicies,
  samples: readonly OutcomeSample[],
  asOf: number,
  complete: boolean,
  baselineMs?: number,
  verifiedSince?: number,
  thresholds?: ReturnType<typeof compileThresholds>
) {
  let incomplete = false
  const decision: IncidentDecision = { action: 'monitor', matches: [] }
  for (const [policy, definition] of Object.entries(policies).sort(
    ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)
  )) {
    for (const rule of [...definition.rules].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    )) {
      const width = duration(rule.when.within)
      const n = rule.when.consecutive ?? 1
      const aligned = n > 1
      const end = aligned ? Math.floor(asOf / width) * width : asOf
      if (aligned && !complete) continue
      const amendments = thresholds?.get(JSON.stringify([policy, rule.id]))
      const applied =
        amendments &&
        applicableThreshold(
          amendments,
          samples,
          end,
          width,
          aligned || verifiedSince !== undefined
        )
      const w = applied?.when ?? rule.when
      if (
        verifiedSince !== undefined &&
        (aligned || !('errors' in w)) &&
        end - n * width < verifiedSince
      ) {
        incomplete = true
        continue
      }
      const windows = Array.from({ length: n }, (_, i) =>
        facts(
          samples,
          end - i * width,
          width,
          aligned || verifiedSince !== undefined
        )
      )
      if (
        !windows.every((f) => {
          if ('errors' in w) return f.faults >= w.errors
          if (!complete || f.requests < w.minRequests) return false
          if ('errorRate' in w)
            return (
              f.faults * 10000 >= Math.round(w.errorRate * 10000) * f.requests
            )
          return (
            f.requests - f.faults >= w.minRequests &&
            f.p95Ms !== undefined &&
            f.p95Ms >= duration(w.p95) &&
            (w.baselineMultiple === undefined ||
              (baselineMs !== undefined &&
                baselineMs > 0 &&
                f.p95Ms >= baselineMs * w.baselineMultiple))
          )
        })
      )
        continue
      decision.matches.push({
        policy,
        rule: rule.id,
        ...(applied && { thresholdVersion: applied.version }),
        ...windows[0],
      })
      if (rule.action === 'incident') {
        decision.action = 'incident'
        if (
          !decision.severity ||
          severityOrder.indexOf(rule.severity) >
            severityOrder.indexOf(decision.severity)
        )
          decision.severity = rule.severity
      } else if (decision.action === 'monitor') decision.action = 'investigate'
    }
  }
  return { decision, incomplete }
}

export function recovered(
  r: RecoveryCondition,
  samples: readonly OutcomeSample[],
  since: number,
  watermark: number
) {
  const width = duration(r.within)
  const end = Math.floor(watermark / width) * width
  if (end - width * r.consecutive < since) return false
  return Array.from({ length: r.consecutive }, (_, i) =>
    facts(samples, end - i * width, width, true)
  ).every(
    (f) =>
      f.requests >= r.minRequests &&
      f.faults * 10000 < f.requests * Math.round(10000 * r.errorRateBelow) &&
      (r.p95Below === undefined ||
        (f.p95Ms !== undefined && f.p95Ms < duration(r.p95Below)))
  )
}
