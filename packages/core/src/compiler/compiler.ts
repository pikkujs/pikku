import type { CheckServices } from '../check/index.js'

export type CompilerServices = Pick<CheckServices, 'files' | 'logger'>

export type CompilerData = {
  /** Project-relative path of the declaring module. */
  source: string
}

export type CompilerWire = {
  /** Stage a generated TypeScript file in this compiler's directory. */
  emit: (file: string, source: string) => void
  /** Import a project source file from any emitted module. */
  importPath: (file: string) => string
}

type Compiler<Phase, Services> = {
  title: string
  phase: Phase
  /**
   * Project-relative files it reads besides source files, such as a lock file.
   * While `pikku dev` or `pikku watch` runs, a change to one generates again.
   */
  reads?: readonly string[]
  func: (
    services: Services,
    data: CompilerData,
    wire: CompilerWire
  ) => void | Promise<void>
}

type Declaration =
  | Compiler<'beforeInspection', CompilerServices>
  | Compiler<'afterInspection', CompilerServices & Pick<CheckServices, 'meta'>>

export type PikkuCompiler = Declaration & { readonly kind: 'pikkuCompiler' }

/**
 * Declare a generator in a project's *.compiler.ts. Source emitted before
 * inspection participates in this build. After inspection the compiler can
 * read the project's metadata and emit consumers under the generated tree.
 */
export const pikkuCompiler = (compiler: Declaration): PikkuCompiler => ({
  ...compiler,
  kind: 'pikkuCompiler',
})
