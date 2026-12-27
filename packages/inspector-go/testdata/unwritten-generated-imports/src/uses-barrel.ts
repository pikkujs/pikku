import { api, type Anything, type Shadowed } from './shared/barrel.js'
import { default as fallback } from './shared/barrel.js'

export const all = [api, fallback]
export type Both = [Anything, Shadowed]
