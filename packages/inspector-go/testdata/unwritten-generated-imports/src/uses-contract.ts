import type { Local, Purchase, Refund as Repayment } from './shared/contract.js'
import type { Lost } from './shared/contract.js'
import type { Nowhere } from './shared/contract.js'

export type All = [Local, Purchase, Repayment, Lost, Nowhere]
