import { BadRequestError } from '@pikku/core/errors'
import type { Filter } from '@pikku/core/function'
import {
  WORKFLOW_STATUSES,
  type WorkflowRunPageOptions,
  type WorkflowStatus,
} from '@pikku/core/workflow'
import { isoDate } from './iso-date.js'

/** The fields a run listing filters on. */
export type WorkflowRunFilter = {
  workflow: string
  status: WorkflowStatus
  /** ISO 8601: runs started at or after it. */
  since: string
  /** ISO 8601: runs started before it. */
  until: string
}

type Parsed = Pick<WorkflowRunPageOptions, 'statuses' | 'since' | 'until'> & {
  workflowName?: string
}

const operand = (field: string, value: unknown): unknown => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value
  }
  const keys = Object.keys(value)
  if (keys.length === 1 && (keys[0] === 'equals' || keys[0] === 'in')) {
    return (value as Record<string, unknown>)[keys[0]]
  }
  throw new BadRequestError(
    `filter.${field} takes a value, a list or { equals } / { in }, not ${keys.join(', ')}`
  )
}

const leaf = (field: string, value: unknown, into: Parsed) => {
  const given = operand(field, value)
  switch (field) {
    case 'workflow':
      if (typeof given !== 'string' || !given) {
        throw new BadRequestError('filter.workflow is a workflow name')
      }
      into.workflowName = given
      return
    case 'status': {
      const statuses = Array.isArray(given) ? given : [given]
      for (const status of statuses) {
        if (!WORKFLOW_STATUSES.includes(status as WorkflowStatus)) {
          throw new BadRequestError(
            `filter.status: ${String(status)} is not a run status`
          )
        }
      }
      // An empty list stays empty: it selects no runs, it does not lift the filter.
      into.statuses = statuses as WorkflowStatus[]
      return
    }
    case 'since':
    case 'until':
      into[field] = isoDate(given as string, `filter.${field}`)
      return
    default:
      throw new BadRequestError(`runs cannot be filtered by ${field}`)
  }
}

/**
 * The list filter as the run store's options: an AND (array) of single-field
 * leaves. OR groups are refused: none of them can be answered from an index.
 */
export const parseRunFilter = (
  filter: Filter<WorkflowRunFilter> | undefined
): Parsed & { workflowName: string } => {
  const parsed: Parsed = {}
  const seen = new Set<string>()
  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(walk)
      return
    }
    if (!node || typeof node !== 'object') {
      throw new BadRequestError('filter is a field predicate or a list of them')
    }
    const entries = Object.entries(node)
    if (entries.length !== 1) {
      throw new BadRequestError(
        'runs cannot be filtered by an OR group; give a list of predicates'
      )
    }
    const [field, value] = entries[0]!
    // A second predicate on a field would silently replace the first, not narrow it.
    if (seen.has(field)) {
      throw new BadRequestError(
        `filter.${field} is given more than once; give one predicate per field`
      )
    }
    seen.add(field)
    leaf(field, value, parsed)
  }
  if (filter !== undefined) walk(filter)
  if (!parsed.workflowName) {
    throw new BadRequestError('filter.workflow is required')
  }
  return parsed as Parsed & { workflowName: string }
}
