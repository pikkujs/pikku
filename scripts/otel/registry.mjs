// DEV-898 migrates the producers and consumers together. Refuse any additional exceptions.
const deprecated = new Set(['db.system', 'messaging.system', 'rpc.service'])

function registryAttributes(registry) {
  if (registry.file_format !== 'resolved/2.0')
    throw new Error('Unsupported registry format')
  return registry.registry.attributes.map(
    (index) => registry.attribute_catalog[index]
  )
}

function scalarKind(type) {
  if (typeof type === 'string') return type === 'boolean' ? 'bool' : type
  if (
    type.members?.every(({ value }) => typeof value === 'string') &&
    type.members.length
  )
    return 'string'
  throw new Error('Unsupported attribute type ' + JSON.stringify(type))
}

export function selectAttributes(selection, upstream, genai, model) {
  const available = new Map()
  function register(attribute) {
    if (available.has(attribute.key))
      throw new Error('Duplicate definition: ' + attribute.key)
    available.set(attribute.key, attribute)
  }
  for (const attr of registryAttributes(upstream)) {
    if (!attr.key.startsWith('gen_ai.')) register(attr)
  }
  for (const attr of registryAttributes(genai)) {
    if (attr.key.startsWith('gen_ai.')) register(attr)
  }
  for (const group of model.groups) {
    for (const attr of group.attributes) {
      if (!/^pikku\.[a-z][a-zA-Z0-9._]*$/.test(attr.id))
        throw new Error('Expected a pikku.* attribute: ' + attr.id)
      register({ ...attr, key: attr.id })
    }
  }

  const deviations = []
  function select(keys, events = false) {
    const kinds = new Map()
    for (const key of keys) {
      const attr = available.get(key)
      if (!attr) throw new Error('Unknown attribute: ' + key)
      if (kinds.has(key)) throw new Error('Duplicate selection: ' + key)
      if (Boolean(attr.deprecated) !== deprecated.has(key)) {
        throw new Error('Review changed deprecation: ' + key)
      }
      if (attr.deprecated) deviations.push(key + ' — ' + attr.deprecated.note)
      let kind = scalarKind(attr.type)
      if (key === 'gen_ai.response.finish_reasons' && kind === 'string[]') {
        deviations.push(
          key + ' — Pikku emits a single string instead of string[].'
        )
        kind = 'string'
      }
      if (
        !['string', 'int', 'double', 'bool'].includes(kind) ||
        (events && kind !== 'string')
      ) {
        throw new Error('Unsupported kind for ' + key + ': ' + kind)
      }
      kinds.set(key, kind)
    }
    return Object.fromEntries(kinds)
  }
  return {
    spans: select(selection.spans),
    events: select(selection.events, true),
    httpMethods: available
      .get('http.request.method')
      ?.type.members?.map(({ value }) => value),
    deviations,
  }
}
