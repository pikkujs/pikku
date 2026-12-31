import { test, describe, beforeEach, afterEach } from 'node:test'
import * as assert from 'assert'
import { NotFoundError } from '../../../src/errors/errors.js'
import { PikkuError } from '../../../src/errors/error-handler.js'
import type { CorePikkuMiddleware } from '../../../src/middleware/middleware.types.js'
import {
  CLIError,
  executeCLI,
  wireCLI,
  runCLICommand,
  pikkuCLIRender,
} from '../../../src/wirings/cli/cli-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { addFunction } from '../../../src/function/function-runner.js'

describe('CLI Runner', () => {
  let singletonServices: any
  let createWireServices: any

  beforeEach(() => {
    resetPikkuState()

    singletonServices = {
      logger: {
        info: () => {},
        warn: () => {},
        error: () => {},
      },
    }

    createWireServices = async () => ({})
  })

  afterEach(() => {
    resetPikkuState()
  })

  describe('runCLICommand', () => {
    test('should throw NotFoundError when program not found', async () => {
      pikkuState(null, 'cli', 'meta', { programs: {}, renderers: {} })

      await assert.rejects(
        async () =>
          runCLICommand({
            program: 'nonexistent',
            commandPath: ['test'],
            data: {},
            singletonServices,
          }),
        NotFoundError
      )
    })

    test('should throw NotFoundError when command not found', async () => {
      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            commands: {
              greet: {
                command: 'greet <name>',
                pikkuFuncId: 'greetFunc',
                positionals: [{ name: 'name', required: true }],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      pikkuState(null, 'cli', 'programs', {
        'test-cli': {
          defaultRenderer: undefined,
          middleware: [],
          renderers: {},
        },
      })

      await assert.rejects(
        async () =>
          runCLICommand({
            program: 'test-cli',
            commandPath: ['nonexistent'],
            data: {},
            singletonServices,
          }),
        NotFoundError
      )
    })

    test('should execute command function with merged data', async () => {
      let receivedData: any
      const testFunc = async (_services: any, data: any, _wire: any) => {
        receivedData = data
        return { success: true }
      }

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            commands: {
              greet: {
                command: 'greet <name>',
                pikkuFuncId: 'greetFunc',
                positionals: [{ name: 'name', required: true }],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      pikkuState(null, 'cli', 'programs', {
        'test-cli': {
          defaultRenderer: undefined,
          middleware: [],
          renderers: {},
        },
      })

      pikkuState(null, 'function', 'meta', {
        greetFunc: {
          pikkuFuncId: 'greetFunc',
          inputSchemaName: null,
          outputSchemaName: null,
          sessionless: true,
        },
      })

      addFunction('greetFunc', { func: testFunc, auth: false })

      const result = await runCLICommand({
        program: 'test-cli',
        commandPath: ['greet'],
        data: { name: 'Alice', loud: true },
        singletonServices,
      })

      assert.strictEqual(result.success, true)
      assert.deepStrictEqual(receivedData, { name: 'Alice', loud: true })
    })

    test('should run middleware before function execution', async () => {
      const executionOrder: string[] = []

      const testMiddleware: CorePikkuMiddleware = async (
        _services,
        _wire,
        next
      ) => {
        executionOrder.push('middleware')
        await next()
      }

      const testFunc = async () => {
        executionOrder.push('function')
        return { success: true }
      }

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            commands: {
              test: {
                command: 'test',
                pikkuFuncId: 'testFunc',
                positionals: [],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      pikkuState(null, 'cli', 'programs', {
        'test-cli': {
          defaultRenderer: undefined,
          middleware: [testMiddleware],
          renderers: {},
        },
      })

      pikkuState(null, 'function', 'meta', {
        testFunc: {
          pikkuFuncId: 'testFunc',
          inputSchemaName: null,
          outputSchemaName: null,
          sessionless: true,
        },
      })

      addFunction('testFunc', { func: testFunc, auth: false })

      await runCLICommand({
        program: 'test-cli',
        commandPath: ['test'],
        data: {},
        singletonServices,
      })

      assert.deepStrictEqual(executionOrder, ['middleware', 'function'])
    })

    test('a group without a function still wraps its child with middleware', async () => {
      const calls: string[] = []
      const layer =
        (name: string): CorePikkuMiddleware =>
        async (_services, _wire, next) => {
          calls.push(name)
          await next()
          calls.push(`/${name}`)
        }
      pikkuState(null, 'cli', 'meta', {
        programs: {
          app: {
            program: 'app',
            options: {},
            commands: {
              view: {
                pikkuFuncId: '',
                positionals: [],
                options: {},
                subcommands: {
                  show: { pikkuFuncId: 'show', positionals: [], options: {} },
                },
              },
            },
          },
        },
        renderers: {},
      })
      pikkuState(null, 'function', 'meta', {
        show: {
          pikkuFuncId: 'show',
          inputSchemaName: null,
          outputSchemaName: null,
          sessionless: true,
        },
      })
      wireCLI({
        program: 'app',
        middleware: [layer('program')],
        commands: {
          view: {
            middleware: [layer('group')],
            subcommands: {
              show: {
                auth: false,
                middleware: [layer('leaf')],
                func: {
                  func: async () => {
                    calls.push('show')
                  },
                },
              },
            },
          },
        },
      } as any)
      await runCLICommand({
        program: 'app',
        commandPath: ['view', 'show'],
        data: {},
        singletonServices,
      })
      assert.deepStrictEqual(calls, [
        'program',
        'group',
        'leaf',
        'show',
        '/leaf',
        '/group',
        '/program',
      ])
    })

    test.skip('should provide CLI context to middleware', async () => {
      let cliContext: any = null

      const testMiddleware: CorePikkuMiddleware = async (
        _services,
        wire,
        next
      ) => {
        cliContext = wire.cli
        await next()
      }

      const testFunc = async () => ({ success: true })

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            commands: {
              greet: {
                command: 'greet <name>',
                pikkuFuncId: 'greetFunc',
                positionals: [{ name: 'name', required: true }],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      pikkuState(null, 'cli', 'programs', {
        'test-cli': {
          defaultRenderer: undefined,
          middleware: [testMiddleware],
          renderers: {},
        },
      })

      pikkuState(null, 'function', 'meta', {
        greetFunc: {
          pikkuFuncId: 'greetFunc',
          inputSchemaName: null,
          outputSchemaName: null,
          sessionless: true,
        },
      })

      addFunction('greetFunc', { func: testFunc, auth: false })

      await runCLICommand({
        program: 'test-cli',
        commandPath: ['greet'],
        data: { name: 'Alice' },
        singletonServices,
      })

      assert.ok(cliContext, 'CLI context should be set by middleware')
      assert.strictEqual(cliContext.program, 'test-cli')
      assert.deepStrictEqual(cliContext.command, ['greet'])
      assert.deepStrictEqual(cliContext.data, { name: 'Alice' })
    })

    test('should throw error when auth required but no session', async () => {
      const testFunc = async () => ({ success: true })

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            commands: {
              secure: {
                command: 'secure',
                pikkuFuncId: 'secureFunc',
                positionals: [],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      pikkuState(null, 'function', 'meta', {
        secureFunc: {
          pikkuFuncId: 'secureFunc',
          inputSchemaName: null,
          outputSchemaName: null,
          sessionless: true,
        },
      })

      addFunction('secureFunc', { func: testFunc, auth: true })

      await assert.rejects(
        async () =>
          runCLICommand({
            program: 'test-cli',
            commandPath: ['secure'],
            data: {},
            singletonServices,
            createWireServices,
          }),
        /Authentication required/
      )
    })
  })

  describe('wireCLI', () => {
    test('should register CLI program and commands', () => {
      const greetFunc = async () => 'Hello'

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'my-cli': {
            program: 'my-cli',
            commands: {
              greet: {
                command: 'greet <name>',
                pikkuFuncId: 'greetFunc',
                positionals: [{ name: 'name', required: true }],
                options: {
                  loud: {
                    description: 'Use loud greeting',
                    short: 'l',
                    default: false,
                  },
                },
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      wireCLI({
        program: 'my-cli',
        commands: {
          greet: greetFunc,
        },
      })

      const programs = pikkuState(null, 'cli', 'programs')
      assert.ok(programs['my-cli'])
      assert.strictEqual(programs['my-cli'].middleware.length, 0)
    })

    test('should register CLI with global middleware', () => {
      const middleware: CorePikkuMiddleware = async (_s, _i, next) => {
        await next()
      }

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'my-cli': {
            program: 'my-cli',
            commands: {},
            options: {},
          },
        },
        renderers: {},
      })

      wireCLI({
        program: 'my-cli',
        commands: {},
        middleware: [middleware],
      })

      const programs = pikkuState(null, 'cli', 'programs')
      assert.strictEqual(programs['my-cli'].middleware.length, 1)
      assert.strictEqual(programs['my-cli'].middleware[0], middleware)
    })

    test('should skip when CLI metadata not found', () => {
      pikkuState(null, 'cli', 'meta', { programs: {}, renderers: {} })

      wireCLI({
        program: 'nonexistent',
        commands: {},
      })

      const programs = pikkuState(null, 'cli', 'programs')
      assert.strictEqual(programs['nonexistent'], undefined)
    })

    test('enforces command-level permissions declared on a CLI command', async () => {
      let functionRan = false

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'sec-cli': {
            program: 'sec-cli',
            commands: {
              secret: {
                command: 'secret',
                pikkuFuncId: 'secretFunc',
                positionals: [],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })
      pikkuState(null, 'function', 'meta', {
        secretFunc: {
          pikkuFuncId: 'secretFunc',
          inputSchemaName: null,
          outputSchemaName: null,
          sessionless: true,
        },
      })

      wireCLI({
        program: 'sec-cli',
        commands: {
          // command.func is a function-config object, so unwrapFunc reads the
          // inner func's auth/permissions and previously dropped the
          // command-level ones — the branch this fix restores.
          secret: {
            func: {
              func: async () => {
                functionRan = true
                return {}
              },
            },
            // A permission that always denies.
            permissions: { deny: async () => false },
          } as any,
        },
      })

      const result = await runCLICommand({
        program: 'sec-cli',
        commandPath: ['secret'],
        data: {},
        singletonServices,
        createWireServices,
      }).catch((error) => ({ success: false, error }))

      assert.equal(
        functionRan,
        false,
        'the function must not run when a declared permission denies'
      )
      assert.notEqual(
        (result as any).success,
        true,
        'the command must not report success when permission is denied'
      )
    })
  })

  describe('pikkuCLIRender', () => {
    test('should create CLI renderer function', () => {
      const renderer = pikkuCLIRender((services, data) => {
        console.log(data)
      })

      assert.strictEqual(typeof renderer, 'function')
    })

    test('should preserve renderer function behavior', async () => {
      let receivedData: any
      const renderer = pikkuCLIRender((services, data) => {
        receivedData = data
      })

      await renderer({} as any, { test: 'value' })
      assert.deepStrictEqual(receivedData, { test: 'value' })
    })
  })

  describe('executeCLI', () => {
    test('should require args to be provided', async () => {
      await assert.rejects(
        () =>
          executeCLI({
            programName: 'test-cli',
            createSingletonServices: async () => singletonServices,
          }),
        /CLI arguments are required/
      )
    })

    test('should throw CLIError when the program is missing from cli metadata', async () => {
      await assert.rejects(
        () =>
          executeCLI({
            programName: 'test-cli',
            args: [],
            createSingletonServices: async () => singletonServices,
          }),
        /CLI program "test-cli" not found/
      )
    })

    test('should print help and return when --help is requested', async () => {
      const logs: string[] = []
      const originalLog = console.log
      console.log = (message?: any) => {
        logs.push(String(message))
      }

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            description: 'Test CLI',
            commands: {
              greet: {
                command: 'greet <name>',
                description: 'Greets someone',
                pikkuFuncId: 'greetFunc',
                positionals: [{ name: 'name', required: true }],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      try {
        await executeCLI({
          programName: 'test-cli',
          args: ['--help'],
          createSingletonServices: async () => singletonServices,
        })
      } finally {
        console.log = originalLog
      }

      assert.ok(logs[0]?.includes('test-cli'))
      assert.ok(logs[0]?.includes('greet'))
    })

    test('should show help and throw CLIError for unknown commands', async () => {
      const logs: string[] = []
      const originalLog = console.log
      console.log = (message?: any) => {
        logs.push(String(message))
      }

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            commands: {
              greet: {
                command: 'greet <name>',
                description: 'Greets someone',
                pikkuFuncId: 'greetFunc',
                positionals: [{ name: 'name', required: true }],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      try {
        await assert.rejects(
          () =>
            executeCLI({
              programName: 'test-cli',
              args: ['unknown'],
              createSingletonServices: async () => singletonServices,
            }),
          (error: any) => {
            assert.ok(error instanceof CLIError)
            assert.strictEqual(error.message, 'Unknown command')
            assert.strictEqual(error.exitCode, 1)
            return true
          }
        )
      } finally {
        console.log = originalLog
      }

      assert.ok(logs[0]?.includes('test-cli'))
    })

    test('should print parse errors and throw CLIError', async () => {
      const errors: string[] = []
      const originalError = console.error
      console.error = (message?: any) => {
        errors.push(String(message))
      }

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            commands: {
              greet: {
                command: 'greet <name>',
                pikkuFuncId: 'greetFunc',
                positionals: [{ name: 'name', required: true }],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      try {
        await assert.rejects(
          () =>
            executeCLI({
              programName: 'test-cli',
              args: ['greet'],
              createSingletonServices: async () => singletonServices,
            }),
          (error: any) => {
            assert.ok(error instanceof CLIError)
            assert.ok(error.message.includes('Missing required argument: name'))
            return true
          }
        )
      } finally {
        console.error = originalError
      }

      assert.strictEqual(errors[0], 'Errors:')
      assert.ok(errors[1]?.includes('Missing required argument: name'))
    })

    test('should create config and singleton services with parsed data and execute the command', async () => {
      let receivedConfigData: any
      let receivedConfig: any
      let executed = false

      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            commands: {
              greet: {
                command: 'greet <name>',
                pikkuFuncId: 'greetFunc',
                positionals: [{ name: 'name', required: true }],
                options: {
                  loud: {
                    description: 'Use loud greeting',
                    short: 'l',
                    default: false,
                  },
                },
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      pikkuState(null, 'cli', 'programs', {
        'test-cli': {
          defaultRenderer: undefined,
          middleware: [],
          renderers: {},
        },
      })

      pikkuState(null, 'function', 'meta', {
        greetFunc: {
          pikkuFuncId: 'greetFunc',
          inputSchemaName: null,
          outputSchemaName: null,
          sessionless: true,
        },
      })

      addFunction('greetFunc', {
        func: async () => {
          executed = true
          return undefined
        },
        auth: false,
      })

      await executeCLI({
        programName: 'test-cli',
        args: ['greet', 'Alice', '--loud'],
        createConfig: async (_variables, data) => {
          receivedConfigData = data
          return { config: true }
        },
        createSingletonServices: async (config) => {
          receivedConfig = config
          return singletonServices
        },
      })

      assert.deepStrictEqual(receivedConfigData, {
        name: 'Alice',
        loud: true,
      })
      assert.deepStrictEqual(receivedConfig, { config: true })
      assert.strictEqual(executed, true)
      assert.strictEqual(
        pikkuState(null, 'package', 'singletonServices'),
        singletonServices
      )
    })
    const wireFailingCommand = (error: unknown) => {
      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            commands: {
              boom: {
                command: 'boom',
                pikkuFuncId: 'boomFunc',
                positionals: [],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })
      pikkuState(null, 'cli', 'programs', {
        'test-cli': {
          defaultRenderer: undefined,
          middleware: [],
          renderers: {},
        },
      })
      pikkuState(null, 'function', 'meta', {
        boomFunc: {
          pikkuFuncId: 'boomFunc',
          inputSchemaName: null,
          outputSchemaName: null,
          sessionless: true,
        },
      })
      addFunction('boomFunc', {
        func: async () => {
          throw error
        },
        auth: false,
      })
    }

    const captureStderr = async (run: () => Promise<void>) => {
      const errors: string[] = []
      const originalError = console.error
      console.error = (message?: any) => {
        errors.push(String(message))
      }
      try {
        await assert.rejects(run, CLIError)
      } finally {
        console.error = originalError
      }
      return errors
    }

    test('should print an expected failure as its message alone', async () => {
      wireFailingCommand(new PikkuError('Refusing to run — the seed drifted.'))

      const errors = await captureStderr(() =>
        executeCLI({
          programName: 'test-cli',
          args: ['boom'],
          createSingletonServices: async () => singletonServices,
        })
      )

      assert.deepStrictEqual(errors, ['Refusing to run — the seed drifted.'])
    })

    test('should keep the stack of an unexpected failure', async () => {
      wireFailingCommand(new TypeError('cannot read x of undefined'))

      const errors = await captureStderr(() =>
        executeCLI({
          programName: 'test-cli',
          args: ['boom'],
          createSingletonServices: async () => singletonServices,
        })
      )

      assert.strictEqual(errors.length, 1)
      assert.ok(errors[0]!.startsWith('TypeError: cannot read x of undefined'))
      assert.ok(errors[0]!.includes('at '))
      assert.ok(!errors[0]!.includes('Error: Error:'))
    })

    test('should add the stack of an expected failure when --verbose is passed', async () => {
      wireFailingCommand(new PikkuError('Refusing to run.'))

      const errors = await captureStderr(() =>
        executeCLI({
          programName: 'test-cli',
          args: ['boom', '--verbose'],
          createSingletonServices: async () => singletonServices,
        })
      )

      // `--verbose` is not an option this command declares, so the parser
      // warns about it first — the trace is whatever it printed last.
      const printed = errors.at(-1)!
      assert.ok(printed.startsWith('Refusing to run.\n'))
      assert.ok(printed.includes('at '))
    })
  })
  describe('--json output', () => {
    const wireGreet = (
      renderers: Record<string, any>,
      defaultRenderer: any
    ) => {
      pikkuState(null, 'cli', 'meta', {
        programs: {
          'test-cli': {
            program: 'test-cli',
            commands: {
              greet: {
                command: 'greet',
                pikkuFuncId: 'greetFunc',
                positionals: [],
                options: {},
              },
            },
            options: {},
          },
        },
        renderers: {},
      })

      pikkuState(null, 'cli', 'programs', {
        'test-cli': { defaultRenderer, middleware: [], renderers },
      })

      pikkuState(null, 'function', 'meta', {
        greetFunc: {
          pikkuFuncId: 'greetFunc',
          inputSchemaName: null,
          outputSchemaName: null,
          sessionless: true,
        },
      })

      addFunction('greetFunc', {
        func: async () => ({ name: 'Alice' }),
        auth: false,
      })
    }

    const captureStdout = async (fn: () => Promise<unknown>) => {
      const lines: string[] = []
      const original = console.log
      console.log = (...args: unknown[]) => {
        lines.push(args.map(String).join(' '))
      }
      try {
        await fn()
      } finally {
        console.log = original
      }
      return lines
    }

    test('serialises the result for a command with no renderer of its own', async () => {
      const textOnly = () => {}
      wireGreet({}, textOnly)

      const lines = await captureStdout(() =>
        runCLICommand({
          program: 'test-cli',
          commandPath: ['greet'],
          data: { json: true },
          singletonServices,
          createWireServices,
        })
      )

      assert.deepEqual(lines, ['{"name":"Alice"}'])
    })

    test('--output json is equivalent to --json', async () => {
      const textOnly = () => {}
      wireGreet({}, textOnly)

      const lines = await captureStdout(() =>
        runCLICommand({
          program: 'test-cli',
          commandPath: ['greet'],
          data: { output: 'json' },
          singletonServices,
          createWireServices,
        })
      )

      assert.deepEqual(lines, ['{"name":"Alice"}'])
    })

    test('json overrides a command renderer', async () => {
      let renderedWith: unknown
      wireGreet(
        {
          greet: (_s: any, data: any) => {
            renderedWith = data
          },
        },
        () => {}
      )

      const lines = await captureStdout(() =>
        runCLICommand({
          program: 'test-cli',
          commandPath: ['greet'],
          data: { json: true },
          singletonServices,
          createWireServices,
        })
      )

      assert.equal(renderedWith, undefined)
      assert.deepEqual(lines, ['{"name":"Alice"}'])
    })

    test('without json the command renderer still wins', async () => {
      let renderedWith: unknown
      wireGreet(
        {
          greet: (_s: any, data: any) => {
            renderedWith = data
          },
        },
        () => {}
      )

      const lines = await captureStdout(() =>
        runCLICommand({
          program: 'test-cli',
          commandPath: ['greet'],
          data: {},
          singletonServices,
          createWireServices,
        })
      )

      assert.deepEqual(renderedWith, { name: 'Alice' })
      assert.deepEqual(lines, [])
    })
  })

  describe('package commands', () => {
    const packageName = '@test/cli-package'
    let out: unknown[]
    const realLog = console.log

    const setup = (commandConfig: Record<string, any>) => {
      pikkuState(null, 'cli', 'meta', {
        programs: {
          app: {
            program: 'app',
            commands: {
              pkg: {
                pikkuFuncId: '',
                positionals: [],
                options: {},
                subcommands: {
                  echo: {
                    pikkuFuncId: 'pkgEcho',
                    packageName,
                    positionals: [],
                    options: { tags: { description: 'Tags' } },
                  },
                },
              },
            },
            options: {},
          },
        },
        renderers: {},
      })
      pikkuState(packageName, 'function', 'meta', {
        pkgEcho: {
          pikkuFuncId: 'pkgEcho',
          inputSchemaName: 'PkgEchoInput',
          outputSchemaName: null,
          sessionless: true,
        },
      })
      const original = {
        func: async (_services: any, data: any) => ({
          ...data,
          ran: 'package',
        }),
      }
      pikkuState(packageName, 'function', 'functions').set(
        'pkgEcho',
        original as any
      )
      pikkuState(packageName, 'misc', 'schemas').set('PkgEchoInput', {
        type: 'object',
        properties: { tags: { type: 'array', items: { type: 'string' } } },
      })
      wireCLI({
        program: 'app',
        commands: {
          pkg: {
            subcommands: {
              echo: { func: async () => ({}), ...commandConfig },
            },
          },
        },
        render: (_s: any, data: any) => console.log(JSON.stringify(data)),
      } as any)
      return original
    }

    beforeEach(() => {
      out = []
      console.log = (...args: unknown[]) => void out.push(args.join(' '))
    })

    afterEach(() => {
      console.log = realLog
    })

    test('command-level auth keeps the package function and is enforced', async () => {
      const original = setup({ auth: true })
      const registered = pikkuState(packageName, 'function', 'functions').get(
        'pkgEcho'
      ) as any
      assert.strictEqual(registered.func, original.func)
      assert.strictEqual(registered.auth, true)
      assert.strictEqual(
        pikkuState(null, 'function', 'functions').has('pkgEcho'),
        false
      )
      await assert.rejects(
        runCLICommand({
          program: 'app',
          commandPath: ['pkg', 'echo'],
          data: {},
          singletonServices,
        }),
        (error: any) => error.constructor.name === 'MissingSessionError'
      )
    })

    test('command-level permissions keep the package function', () => {
      const original = setup({ auth: false, permissions: { admin: [] } })
      const registered = pikkuState(packageName, 'function', 'functions').get(
        'pkgEcho'
      ) as any
      assert.strictEqual(registered.func, original.func)
      assert.deepStrictEqual(registered.permissions, { admin: [] })
    })

    test('the package schema accumulates repeated array options before invocation', async () => {
      setup({ auth: false })
      await executeCLI({
        programName: 'app',
        args: ['pkg', 'echo', '--tags', 'a', '--tags', 'b,c'],
        createSingletonServices: async () => singletonServices,
      })
      assert.deepStrictEqual(
        out.at(-1),
        JSON.stringify({ tags: ['a', 'b', 'c'], ran: 'package' })
      )
    })

    test('input is shaped by the schema of the command package', async () => {
      setup({ auth: false })
      await runCLICommand({
        program: 'app',
        commandPath: ['pkg', 'echo'],
        data: { tags: 'a,b', extra: 'dropped' },
        singletonServices,
      })
      assert.deepStrictEqual(
        out.at(-1),
        JSON.stringify({ tags: ['a', 'b'], ran: 'package' })
      )
    })
  })
})
