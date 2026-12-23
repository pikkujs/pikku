import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import { definePlugin } from '../../../src/wirings/addon/define-plugin.js'

describe('definePlugin', () => {
  test('returns the manifest it is given, new fields and all', () => {
    const manifest = {
      title: 't',
      screens: [],
      widgets: {
        mini: {
          title: 'w',
          description: 'd',
          states: ['full'] as const,
          actions: [] as const,
          component: () => Promise.resolve({ default: null }),
        },
      },
      arrangedScreens: {
        health: {
          path: '/health-next',
          title: 'h',
          scope: 'project' as const,
          source: 'healthScreen',
          slots: [{ widget: 'mini', from: 'mini' }],
        },
      },
    }
    assert.equal(definePlugin(manifest), manifest)
  })

  test('keeps a messaging setup as declared', () => {
    const manifest = {
      title: 't',
      screens: [],
      messaging: {
        slack: {
          title: 'slack_messaging__title',
          setup: [
            { kind: 'keys', secret: 'SLACK_CREDENTIALS', text: 'slack_keys' },
            { kind: 'check', expect: 'verified', text: 'slack_check' },
          ],
        },
      },
    } as const
    assert.equal(definePlugin(manifest as any), manifest)
  })

  test('keeps trigger source setups as declared', () => {
    const manifest = {
      title: 't',
      screens: [],
      triggerSources: {
        bank: {
          title: 'bank_source__title',
          setup: [
            { kind: 'keys', secret: 'bankWebhookSecret', text: 'bank_keys' },
            { kind: 'manual', text: 'bank_manual', values: { menu: 'Dev' } },
          ],
        },
      },
    } as const
    assert.equal(definePlugin(manifest as any), manifest)
  })
})
