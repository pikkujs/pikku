import { strict as assert } from 'node:assert'
import { describe, test } from 'node:test'
import { serializeAddonRefs } from '../../../../src/functions/wirings/functions/serialize-addon-refs.js'

describe('serializeAddonRefs', () => {
  const state = {
    addonHttp: {
      ext: {
        helloRoutes: {
          basePath: '/ext',
          tags: [],
          routes: {
            hello: {
              method: 'get',
              route: '/hello',
              func: { pikkuFuncId: 'ext:hello' },
              auth: null,
              contentType: null,
              sse: null,
              timeout: null,
            },
          },
        },
      },
    },
    addonChannel: {
      ext: { helloChannel: { hello: { pikkuFuncId: 'ext:hello' } } },
    },
    addonCli: {
      ext: {
        helloCommands: {
          hello: { pikkuFuncId: 'ext:hello', positionals: [], options: {} },
        },
      },
    },
  }

  test('binds funcs to ref() and keys maps by namespace:contract', () => {
    const output = serializeAddonRefs(state)

    assert.match(output, /"ext:helloRoutes":/)
    assert.match(output, /"ext:helloChannel":/)
    assert.match(output, /"ext:helloCommands":/)

    // Each function is proxied via ref(), never value-imported.
    assert.match(output, /func: ref\("ext:hello"\)/)
    assert.doesNotMatch(output, /import .* from '@/)

    // HTTP route preserves method/route/basePath, drops null meta fields.
    assert.match(output, /"method": "get"/)
    assert.match(output, /"route": "\/hello"/)
    assert.match(output, /basePath: "\/ext"/)
    assert.doesNotMatch(output, /contentType/)

    // Helpers are exported for the #pikku barrel.
    assert.match(output, /export const refHTTP/)
    assert.match(output, /export const refChannel/)
    assert.match(output, /export const refCLI/)
  })

  test('a subscribed function gets its own proxy, as ref() has no type for it', () => {
    const route = (name: string, sse: boolean | null) => ({
      method: 'get',
      route: `/${name}`,
      func: { pikkuFuncId: `ext:${name}` },
      sse,
    })
    const output = serializeAddonRefs({
      addonHttp: {
        ext: {
          routes: {
            routes: {
              hello: route('hello', null),
              events: route('events', true),
            },
          },
        },
      },
      addonChannel: {
        ext: { live: { follow: { pikkuFuncId: 'ext:events' } } },
      },
      addonCli: {},
      addonFunctions: {
        ext: { hello: {}, events: { subscribe: { topicPattern: 'news' } } },
      } as any,
    })
    assert.match(output, /func: ref\("ext:hello"\)/)
    assert.match(output, /func: __refSubscribe\("ext:events"\), "sse": true/)
    assert.match(output, /"follow": \{ func: __refSubscribe\("ext:events"\)/)
    assert.doesNotMatch(output, /[^_]ref\("ext:events"\)/)
    assert.match(output, /const __refSubscribe = /)
    assert.doesNotMatch(serializeAddonRefs(state), /__refSubscribe/)
  })

  test('lists stay writable inside the const maps', () => {
    const output = serializeAddonRefs({
      ...state,
      addonHttp: {
        ext: {
          routes: {
            tags: ['public'],
            routes: {
              hello: {
                method: 'get',
                route: '/hello',
                func: { pikkuFuncId: 'ext:hello' },
                tags: ['greeting'],
              },
            },
          },
        },
      },
    })
    assert.match(output, /tags: \["public"\] as string\[\]/)
    assert.match(output, /"tags": \["greeting"\] as string\[\]/)
  })

  test('emits empty maps when there are no addon contracts', () => {
    const output = serializeAddonRefs({
      addonHttp: {},
      addonChannel: {},
      addonCli: {},
    })
    assert.match(output, /const __addonHttp = \{\} as const/)
    assert.match(output, /export const refHTTP/)
  })
  test('keeps nested groups, descriptions, parameters and renderers of a CLI contract', () => {
    const output = serializeAddonRefs({
      addonHttp: {},
      addonChannel: {},
      addonCli: {
        ext: {
          cmds: {
            run: {
              pikkuFuncId: 'ext:run',
              packageName: '@acme/ext',
              parameters: '<name>',
              positionals: [{ name: 'name', required: true }],
              options: {},
              description: 'Run it',
              renderName: 'renderRun',
            },
            group: {
              pikkuFuncId: '',
              positionals: [],
              options: {},
              description: 'A group',
              subcommands: {
                inner: {
                  pikkuFuncId: 'ext:inner',
                  packageName: '@acme/ext',
                  positionals: [],
                  options: {},
                },
              },
            },
          },
        },
      },
    })
    assert.match(
      output,
      /import \* as __renderers__acme_ext from '@acme\/ext\/renderers'/
    )
    assert.match(output, /description: "Run it"/)
    assert.match(output, /parameters: "<name>" as any/)
    assert.match(output, /render: __renderers__acme_ext\["renderRun"\]/)
    assert.match(
      output,
      /"group": \{ description: "A group", options: \{\}, subcommands: \{ "inner": \{ func: ref\("ext:inner"\)/
    )
  })
})
