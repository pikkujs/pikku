/** One version of a project asset. The host resolves these identifiers within the authorized project. */
export type HarnessAssetRef = { id: string; version: string }
export type HarnessAsset = HarnessAssetRef & {
  mediaType: string
  inputs?: readonly HarnessAssetRef[]
}

/** Discovery hints only. A host must still authorize each input and verify outputs. */
export type HarnessAssets = {
  accepts?: readonly string[]
  produces?: readonly string[]
}

const mediaPattern =
  /^(?:\*\/\*|[a-z0-9][a-z0-9!#$&^_.+-]*\/(?:\*|[a-z0-9][a-z0-9!#$&^_.+-]*))$/i

/** A direct lookup, never an instruction to run a matching harness. */
export function assetGraph(
  harnesses: readonly { name: string; assets?: HarnessAssets }[],
  mediaType: string
) {
  if (!mediaPattern.test(mediaType) || mediaType.includes('*'))
    throw new Error('Expected a concrete media type such as image/png')
  const type = mediaType.toLowerCase()
  const patterns = new Set([type, type.split('/')[0] + '/*', '*/*'])
  const matches = (key: keyof HarnessAssets) =>
    harnesses
      .filter(({ assets }) =>
        assets?.[key]?.some((pattern) => patterns.has(pattern.toLowerCase()))
      )
      .map(({ name }) => name)
      .sort()
  return { accepts: matches('accepts'), produces: matches('produces') }
}
