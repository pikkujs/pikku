declare const pikkuWorkflowGraph: any
declare const others: any
declare const dyn: string
declare const fn: string
declare const shared: any
declare const target: string
declare const other: any
// A graph the compiler cannot convert fails the build (PKU646); it is never
// compiled with the part it could not read left out. One refusal per rule.
export const graphOk = pikkuWorkflowGraph({
  auth: false,
  nodes: { a: 'ra', b: 'rb', c: 'rc' },
  config: {
    a: {
      next: { yes: 'b', no: ['c'] },
      recover: 'ignore',
      compensate: false,
      mode: 'sequential',
      retries: 2,
      retryDelay: '1s',
      notes: 'n',
      input: (ref: any, template: any) => ({ id: ref('a', 'id'), t: template('x$0', [ref('a', 'y')]), n: -1 }),
      forEach: (ref: any) => ref('a', 'items'),
    },
    b: { retryDelay: 100, forEach: 'a' },
  },
})
export const badNodes = pikkuWorkflowGraph({
  auth: false,
  nodes: { ...others, [dyn]: 'rb', c: fn, d: 'rd' },
  config: { d: { next: 'ghost' } },
})
export const badTopLevel = pikkuWorkflowGraph({ auth: false, nodes: shared, config: shared })
export const badConfig = pikkuWorkflowGraph({
  auth: false,
  nodes: { a: 'ra', b: 'rb' },
  config: { ghost: { next: 'a' }, a: shared, b: { ['next']: 'a' } },
})
export const badOptions = pikkuWorkflowGraph({
  auth: false,
  nodes: { a: 'ra', b: 'rb' },
  config: {
    a: { onError: 'b', timeout: 5, compensate: true, retries: target, retryDelay: target, mode: target, notes: target },
    b: { next: target, recover: other },
  },
})
export const badValues = pikkuWorkflowGraph({
  auth: false,
  nodes: { a: 'ra', b: 'rb' },
  config: {
    a: { next: ['b', target], recover: { x: target }, input: (ref: any) => ({ id: other.id, ids: [1, other], ...others }), forEach: (ref: any) => [1] },
    b: { input: shared, forEach: target },
  },
})
export const badTargets = pikkuWorkflowGraph({
  auth: false,
  nodes: { a: 'ra', b: 'rb' },
  config: {
    a: { next: ['b', 'ghost'], recover: 'phantom' },
    b: { next: { ok: 'ghost', no: ['a', 'spectre'] }, recover: 'ignore' },
  },
})
export const badTemplate = pikkuWorkflowGraph({
  auth: false,
  nodes: { a: 'ra' },
  config: { a: { input: (ref: any, template: any) => ({ t: template('$0-$2', [ref('a', 'x')]) }) } },
})
export const badKeys = pikkuWorkflowGraph({
  auth: false,
  name: fn,
  title: 'x',
  nodes: { a: 'ra' },
})
