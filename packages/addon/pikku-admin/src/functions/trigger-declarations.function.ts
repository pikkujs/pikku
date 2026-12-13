import { pikkuFunc } from '#pikku/addon/function'
import type { TriggerDeclarationsMeta } from '@pikku/core/trigger'

export const triggerDeclarations = pikkuFunc<null, TriggerDeclarationsMeta>({
  title: 'Trigger Declarations',
  description:
    'The triggers declared with disabled and every listener source by name, which the runtime trigger meta leaves out. Empty when the app has no generated declarations file.',
  tags: ['admin:triggers'],
  expose: true,
  scopes: ['admin:triggers:read'],
  func: async ({ metaService }) =>
    (await metaService.getTriggerDeclarationsMeta?.()) ?? {
      disabledTriggers: [],
      listenerSources: [],
    },
})
