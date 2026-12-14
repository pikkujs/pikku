import { pikkuFunc } from './helper.js'
import type { Event, Line, Tree } from './types.js'

// The output is inferred from a returned object literal that holds named types.
export const receive = pikkuFunc({
  func: async (_s, data: { body: unknown }) => {
    const event = data.body as Event
    return { events: [{ name: event.type, id: event.id, data: event }] }
  },
})

export const lines = pikkuFunc({
  func: async (_s, _data: { order: string }) => {
    const line: Line = { sku: 'a' }
    return { first: line, rest: { more: [line] } }
  },
})

// A type that contains itself, declared as a contract type.
export const tree = pikkuFunc<Tree, Tree>({ func: async (_s, data) => data })
