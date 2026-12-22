import { getModelDefinitions, pikkuAgent, type ModelAlias } from '#pikku/agent'

const valid: ModelAlias[] = ['reasoning', 'fast']
const definitions = getModelDefinitions()
// @ts-expect-error The generated registry is read-only.
definitions.fast = { name: 'Fast', description: 'Replacement' }
for (const model of valid) {
  pikkuAgent({
    name: 'example',
    description: 'Checks generated aliases.',
    goal: 'Answer questions.',
    model,
  })
}

pikkuAgent({
  name: 'example',
  description: 'Checks generated aliases.',
  goal: 'Answer questions.',
  // @ts-expect-error Only the declaration export names can select a managed model.
  model: 'Reasoning',
})
