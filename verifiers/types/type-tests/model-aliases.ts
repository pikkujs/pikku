import { pikkuAgent, type ModelAlias } from '#pikku/agent'

const valid: ModelAlias[] = ['reasoning', 'fast']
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
