export type Event = {
  id: string
  type: string
  data: { object: Record<string, unknown> & { metadata?: Record<string, unknown> | null } }
}

export interface Line {
  sku: string
}

export type Tree = { value: string; children: Tree[] }
