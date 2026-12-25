import { pikkuCompiler } from '@pikku/core/compiler'

export const arithmetic = pikkuCompiler({
  title: 'Generate an authenticated arithmetic operation',
  phase: 'beforeInspection',
  func: (_, __, { emit }) => {
    emit(
      'functions.gen.ts',
      `import { pikkuSessionlessFunc } from '#pikku/function'

export const doubleNumber = pikkuSessionlessFunc<{ value: number }, { result: number }>({
  auth: true,
  expose: true,
  readonly: true,
  func: async (_, { value }) => ({ result: value * 2 }),
})
`
    )
  },
})

export const arithmeticIndex = pikkuCompiler({
  title: 'Index the inspected operations',
  phase: 'afterInspection',
  func: ({ meta }, _, { emit }) => {
    const names = ['doubleNumber', 'addNumbers']
    for (const name of names) {
      if (!meta.functions[name]) throw new Error(`Missing metadata for ${name}`)
    }
    emit(
      'index.gen.ts',
      `export const functions = ${JSON.stringify(names)} as const\n`
    )
  },
})
