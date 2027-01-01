import { wireMessaging } from './core.js'

export const slack = wireMessaging({ name: 'slack', adapter: {} })

export const off = wireMessaging({ name: 'off', adapter: {}, disabled: true })
