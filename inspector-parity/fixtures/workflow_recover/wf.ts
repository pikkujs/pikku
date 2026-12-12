declare const pikkuWorkflowGraph: any
// Graphs with real `recover` and `compensate: false` source. The core walker
// test (packages/core/test/wirings/workflow/graph/graph-recover-compiled.test.ts)
// runs the meta Go compiles from this file.
export const graphRecover = pikkuWorkflowGraph({
  auth: false,
  nodes: {
    charge: 'chargeCard',
    fallbackCharge: 'chargeFallback',
    ship: 'shipOrder',
    ['send receipt']: 'sendReceipt',
  },
  config: {
    charge: { next: 'ship', recover: 'fallbackCharge' },
    fallbackCharge: { next: 'ship' },
    ship: { next: 'send receipt' },
    ['send receipt']: { compensate: false },
  },
})
export const graphRecoverIgnore = pikkuWorkflowGraph({
  auth: false,
  nodes: { audit: 'writeAudit', notify: 'sendNotice', done: 'markDone' },
  config: {
    audit: { next: 'notify', recover: 'ignore' },
    notify: { next: 'done', recover: ['done'] },
  },
})
