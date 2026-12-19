// The catalogue scripts/bundle.mjs generates as dist/connectors.js, after tsc.
export type CatalogueEntry = {
  version: string
  /** Each exposed operation and the one service it uses. */
  actions: Record<string, string>
  code: () => Promise<Record<string, any>>
  setup: () => Promise<Record<string, any>>
}

export declare const catalogue: Readonly<Record<string, CatalogueEntry>>
