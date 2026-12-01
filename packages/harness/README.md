# @pikku/harness

Harness declarations for Pikku: `pikkuHarness`, `pikkuHarnessGate` and
`pikkuHarnessGateAgent`, with their types. Experimental.

A harness declares an agent that builds and the gates its work must pass. The
Pikku CLI reads the declarations from your source; a harness engine outside the
app runs them. Nothing here is part of a deployed app, so install it as a dev
dependency.

## Install

```bash
npm install --save-dev @pikku/harness
```

## Usage

```typescript
import { pikkuHarnessGate, type HarnessFinding } from '@pikku/harness'

export const typesGate = pikkuHarnessGate({
  name: 'types',
  description: 'Reports a type error in the change',
  failOn: 'high',
  writes: [],
  func: async (): Promise<HarnessFinding[]> => [],
})
```
