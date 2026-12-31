import { randomUUID } from 'node:crypto'
import { BadRequestError } from '@pikku/core/errors'
import { digest } from './oauth.js'

export type Rule = 'allow' | 'ask' | 'deny'
export type ResearchAction = {
  action: 'request' | 'approve' | 'decline' | 'status' | 'rule'
  requestId?: string
  resource?: string
  rule?: Rule
}
export type Decision = {
  state: 'connected' | 'needsApproval' | 'denied' | 'expired' | 'authorized'
  rule: Rule
  requestId?: string
}
export type Decisions = {
  rules: Record<string, Rule>
  revisions?: Record<string, number>
  pending: { id: string; key: string; intent: string; expiresAt: number }[]
}

// Stored inside the connection generation. The host holds the same lock as
// refresh and disconnect until the new state has been persisted.
export function decide(
  previous: Decisions | undefined,
  operation: string,
  fingerprint: string,
  input: ResearchAction
) {
  const key = digest(operation)
  const rules = { ...previous?.rules }
  const revisions = { ...previous?.revisions }
  let pending = (previous?.pending ?? []).filter(
    (item) => item.expiresAt > Date.now()
  )
  const finish = (state: Decision['state'], requestId?: string) => ({
    decision: { state, rule: rules[key] ?? 'ask', requestId } as Decision,
    decisions: { rules, revisions, pending },
    revision: revisions[key],
  })
  if (input.action === 'rule') {
    if (!input.rule || !['allow', 'ask', 'deny'].includes(input.rule))
      throw new BadRequestError('Choose a rule.')
    revisions[key] = (revisions[key] ?? 0) + 1
    rules[key] = input.rule
    pending = pending.filter((item) => item.key !== key)
    return finish('connected')
  }
  if (input.action === 'request') {
    if (input.requestId) throw new BadRequestError('Unexpected approval.')
    if (rules[key] === 'deny') return finish('denied')
    const id = randomUUID()
    if (rules[key] === 'allow') return finish('authorized', id)
    const existing = pending.find(
      (item) => item.key === key && item.intent === fingerprint
    )
    if (existing) return finish('needsApproval', existing.id)
    if (pending.length >= 100)
      throw new BadRequestError('Review your pending requests first.')
    pending.push({
      id,
      key,
      intent: fingerprint,
      expiresAt: Date.now() + 600000,
    })
    return finish('needsApproval', id)
  }
  if (input.action === 'status' && !input.requestId) return finish('connected')
  const item = pending.find(
    (item) =>
      item.key === key &&
      item.intent === fingerprint &&
      item.id === input.requestId
  )
  if (!item) return finish('expired')
  if (input.action === 'status') return finish('needsApproval', item.id)
  if (input.action !== 'approve' && input.action !== 'decline')
    throw new BadRequestError('Choose an action.')
  pending = pending.filter((p) => p !== item)
  return finish(input.action === 'approve' ? 'authorized' : 'denied', item.id)
}
