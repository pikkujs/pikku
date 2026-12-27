import type { N8nCredentialRef } from './types.js'
import { toKebabCase } from './naming.js'

/**
 * Stable secret/credential name for an n8n credential pointer. A named ref wins
 * (kebabed) — consistent with the `instanceName` `deriveCredentialInstances`
 * derives — otherwise fall back to a per-node name so distinct nodes don't
 * collide onto one generic key.
 */
export function credentialNameForRef(
  ref: N8nCredentialRef | undefined,
  fallback: string
): string {
  if (ref?.name) return toKebabCase(ref.name)
  return toKebabCase(fallback)
}
