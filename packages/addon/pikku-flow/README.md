# @pikku/addon-flow

Use built-in functions for branching, filtering and transforming data in a declarative Pikku workflow.

## Install

```bash
npm install @pikku/addon-flow
```

Set `scaffold.flow` to `true` in `pikku.config.json` and run `pikku all`. To wire the addon yourself, use `wireAddon({ name: 'flow', package: '@pikku/addon-flow' })`.

## Keep two fields from an item

```typescript
import { pikkuFlow } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const pickContact = pikkuFlow({
  nodes: { contact: 'flow:pick' },
  config: {
    contact: {
      input: (ref) => ({
        item: ref('trigger', 'customer'),
        fields: ['name', 'email'],
      }),
    },
  },
})
```
