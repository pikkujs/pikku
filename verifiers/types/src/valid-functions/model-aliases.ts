import { defineModel } from '#pikku/agent'

export const reasoning = defineModel({
  name: 'Reasoning',
  description: 'Plan with tools.',
  capabilities: ['tools', 'stream', 'json_schema'],
})

export const fast = defineModel({
  name: 'Fast',
  description: 'Answer short questions.',
})
