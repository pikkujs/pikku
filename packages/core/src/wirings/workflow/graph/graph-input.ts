export function isDataRef(
  value: unknown
): value is { $ref: string; path?: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$ref' in value &&
    typeof (value as { $ref?: unknown }).$ref === 'string'
  )
}

export interface TemplateValue {
  $template: {
    parts: string[]
    expressions: Array<{ $ref: string; path?: string }>
  }
}

export function isTemplate(value: unknown): value is TemplateValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$template' in value &&
    typeof (value as { $template?: unknown }).$template === 'object'
  )
}

export function getValueAtPath(obj: any, path: string): any {
  if (!path) return obj
  const parts = path.split('.')
  let current = obj
  for (const part of parts) {
    if (current == null) return undefined
    current = current[part]
  }
  return current
}

export function resolveTemplate(
  template: TemplateValue,
  nodeResults: Record<string, any>
): string {
  const { parts, expressions } = template.$template
  let result = ''
  for (let i = 0; i < parts.length; i++) {
    result += parts[i]
    if (i < expressions.length) {
      const expr = expressions[i]!
      const nodeResult = nodeResults[expr.$ref]
      const value = expr.path
        ? getValueAtPath(nodeResult, expr.path)
        : nodeResult
      result += String(value ?? '')
    }
  }
  return result
}

export function resolveValue(
  value: unknown,
  nodeResults: Record<string, any>
): any {
  if (isDataRef(value)) {
    if (value.$ref === '$item' && !('$item' in nodeResults)) {
      return value
    }
    const source = nodeResults[value.$ref]
    return value.path ? getValueAtPath(source, value.path) : source
  }
  if (isTemplate(value)) {
    return resolveTemplate(value, nodeResults)
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveValue(item, nodeResults))
  }
  if (typeof value === 'object' && value !== null) {
    const resolved: Record<string, any> = {}
    for (const [k, v] of Object.entries(value)) {
      resolved[k] = resolveValue(v, nodeResults)
    }
    return resolved
  }
  return value
}

export function resolveSerializedInput(
  input: Record<string, unknown> | undefined,
  nodeResults: Record<string, any>
): Record<string, any> {
  if (!input || Object.keys(input).length === 0) return {}

  const resolved: Record<string, any> = {}
  for (const [key, value] of Object.entries(input)) {
    resolved[key] = resolveValue(value, nodeResults)
  }
  return resolved
}

export function collectReferencedNodeIds(
  value: unknown,
  nodeIds: string[]
): void {
  if (isDataRef(value)) {
    nodeIds.push(value.$ref)
  } else if (isTemplate(value)) {
    for (const expr of value.$template.expressions) {
      nodeIds.push(expr.$ref)
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectReferencedNodeIds(item, nodeIds)
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const v of Object.values(value)) {
      collectReferencedNodeIds(v, nodeIds)
    }
  }
}

export function extractReferencedNodeIds(
  input: Record<string, unknown> | undefined
): string[] {
  if (!input) return []
  const nodeIds: string[] = []
  for (const value of Object.values(input)) {
    collectReferencedNodeIds(value, nodeIds)
  }
  return [...new Set(nodeIds)]
}

export const IGNORED_REFS = new Set(['trigger', '$item', 'unknown'])

export function forEachSource(node: {
  forEach?: unknown
}): { $ref: string; path?: string } | undefined {
  return isDataRef(node.forEach) ? node.forEach : undefined
}

export function describeValue(value: unknown): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  return typeof value
}

export function resolveForEachItems(
  graphName: string,
  nodeId: string,
  node: { forEach?: unknown },
  nodeResults: Record<string, any>
): unknown[] {
  const source = forEachSource(node)
  if (!source) {
    throw new Error(
      `Workflow graph '${graphName}': node '${nodeId}' has an unusable forEach configuration`
    )
  }
  const raw = nodeResults[source.$ref]
  const value = source.path ? getValueAtPath(raw, source.path) : raw
  if (!Array.isArray(value)) {
    const label = source.path ? `${source.$ref}.${source.path}` : source.$ref
    throw new Error(
      `Workflow graph '${graphName}': node '${nodeId}' forEach source '${label}' resolved to ${describeValue(
        value
      )}, expected an array`
    )
  }
  return value
}
