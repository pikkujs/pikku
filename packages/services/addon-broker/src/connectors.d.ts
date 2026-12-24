export declare const pinned: Readonly<Record<string, string>>
export declare const releases: readonly {
  name: string
  version: string
  id: string
}[]
export type Loader = {
  actions: Record<string, string>
  code: () => Promise<Record<string, any>>
  setup: () => Promise<Record<string, any>>
}
export declare const loaders: Readonly<Record<string, Loader>>
