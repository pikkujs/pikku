/**
 * Type constraint: RPCInvoke must require data for object inputs and omit it for void inputs
 *
 * - Void-input functions: invoke('name') — no data argument
 * - Object-input functions: invoke('name', {}) — data argument required
 * - Optional-field objects still require the data argument (pass {})
 */

import type { RPCInvoke } from '#pikku/rpc/pikku-rpc-wirings-map.gen.js'

declare const invoke: RPCInvoke

// Valid: void-input function called without data
void invoke('voidInputRPC')

// Valid: object-input function called with data
void invoke('objectInputRPC', { name: 'test' })

// Valid: optional-field input called with empty object
void invoke('optionalInputRPC', {})

// Valid: optional-field input called with data
void invoke('optionalInputRPC', { filter: 'test' })

// @ts-expect-error — void-input function should not accept data
void invoke('voidInputRPC', {})

// @ts-expect-error — object-input function requires data argument
void invoke('objectInputRPC')

// @ts-expect-error — optional-field input still requires data argument (pass {})
void invoke('optionalInputRPC')
