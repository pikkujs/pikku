/**
 * A rewrite of a project's own source for a breaking change. A codemod must be
 * safe to run again: it rewrites only what still has the old shape, so `pikku
 * update` needs no record of which ones a project has had.
 */
export interface Codemod {
  id: string
  description: string
  /** The source after the rewrite, or the same text when there is nothing to do. */
  transform: (source: string, file: string) => string
}
