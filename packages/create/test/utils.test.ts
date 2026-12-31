// test.js
import { strict as assert } from 'assert'
import { describe, test, before, after } from 'node:test'
import { parse as parseToml } from 'smol-toml'
import fs from 'fs'
import os from 'os'
import path from 'path'

import {
  lazymkdir,
  mergeDirectories,
  mergeJsonFiles,
  replaceFunctionReferences,
  cleanTSConfig,
  cleanPikkuConfig,
  removeFunctionsOnlyFiles,
  wranglerChanges,
  serverlessChanges,
  updatePackageJSONScripts,
  ensureLintSetup,
  deepMerge,
  filterFilesByFeatures,
  withNetworkRetry,
  isTransientNetworkError,
} from '../src/utils.js'

describe('Functions Test Suite', () => {
  let tempRoot: string

  // Create a global temporary directory before the tests run.
  before(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'functions-tests-'))
  })

  // Remove the temporary directory after all tests finish.
  after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  test('deepMerge: merges two simple objects', () => {
    const target = { a: 1, b: { x: 10 } }
    const source = { b: { y: 20 }, c: 3 }
    const result = deepMerge(target, source)
    assert.deepStrictEqual(result, { a: 1, b: { x: 10, y: 20 }, c: 3 })
  })

  test('deepMerge: returns source if target is not an object', () => {
    const result = deepMerge(null, { a: 1 })
    assert.deepStrictEqual(result, { a: 1 })
  })

  test('deepMerge: returns target if source is not an object', () => {
    const result = deepMerge({ a: 1 }, null)
    assert.deepStrictEqual(result, { a: 1 })
  })

  test('deepMerge: ignores __proto__ keys', () => {
    const source = JSON.parse('{"__proto__":{"polluted":"yes"},"safe":true}')
    const result = deepMerge({}, source)
    assert.deepStrictEqual(result, { safe: true })
    assert.strictEqual(({} as any).polluted, undefined)
  })

  test('deepMerge: ignores constructor and prototype keys', () => {
    const source = {
      constructor: { prototype: { polluted: 'yes' } },
      safe: { nested: true },
    }
    const result = deepMerge({}, source)
    assert.deepStrictEqual(result, { safe: { nested: true } })
    assert.strictEqual(({} as any).polluted, undefined)
  })

  test('lazymkdir: creates a directory if it does not exist', async () => {
    const newDir = path.join(tempRoot, 'lazymkdir-subdir')
    await lazymkdir(newDir)
    assert.ok(fs.existsSync(newDir), 'Directory should have been created')
  })

  test('mergeDirectories: moves files and directories from src to dest', () => {
    const testDir = path.join(tempRoot, 'mergeDirectoriesTest')
    const srcDir = path.join(testDir, 'src')
    const destDir = path.join(testDir, 'dest')
    fs.mkdirSync(srcDir, { recursive: true })
    fs.mkdirSync(destDir, { recursive: true })

    // Create a file in srcDir.
    fs.writeFileSync(path.join(srcDir, 'test.txt'), 'hello')

    // Create a nested directory with a file.
    const nestedDir = path.join(srcDir, 'subdir')
    fs.mkdirSync(nestedDir)
    fs.writeFileSync(path.join(nestedDir, 'sub.txt'), 'nested')

    mergeDirectories(srcDir, destDir)

    // Verify srcDir has been removed.
    assert.ok(!fs.existsSync(srcDir), 'Source directory should be removed')

    // Verify file has been moved.
    const movedFile = path.join(destDir, 'test.txt')
    assert.ok(fs.existsSync(movedFile), 'File should be moved to destination')
    assert.strictEqual(fs.readFileSync(movedFile, 'utf-8'), 'hello')

    // Verify nested file has been moved.
    const movedNestedFile = path.join(destDir, 'subdir', 'sub.txt')
    assert.ok(fs.existsSync(movedNestedFile), 'Nested file should be moved')
    assert.strictEqual(fs.readFileSync(movedNestedFile, 'utf-8'), 'nested')
  })

  test('mergeJsonFiles: merges JSON files and deletes originals', () => {
    const testDir = path.join(tempRoot, 'mergeJsonTest')
    const srcDir1 = path.join(testDir, 'src1')
    const srcDir2 = path.join(testDir, 'src2')
    const targetDir = path.join(testDir, 'target')
    fs.mkdirSync(srcDir1, { recursive: true })
    fs.mkdirSync(srcDir2, { recursive: true })
    fs.mkdirSync(targetDir, { recursive: true })

    // Write package.json files in source directories.
    const pkg1 = { scripts: { test: 'echo test' } }
    const pkg2 = { scripts: { build: 'echo build' } }
    fs.writeFileSync(
      path.join(srcDir1, 'package.json'),
      JSON.stringify(pkg1, null, 2)
    )
    fs.writeFileSync(
      path.join(srcDir2, 'package.json'),
      JSON.stringify(pkg2, null, 2)
    )

    mergeJsonFiles([srcDir1, srcDir2], targetDir, 'package.json')

    const mergedPath = path.join(targetDir, 'package.json')
    assert.ok(fs.existsSync(mergedPath), 'Merged JSON file should exist')
    const mergedData = JSON.parse(fs.readFileSync(mergedPath, 'utf-8'))
    assert.deepStrictEqual(mergedData, {
      scripts: { test: 'echo test', build: 'echo build' },
    })

    // Check that original files have been deleted.
    assert.ok(
      !fs.existsSync(path.join(srcDir1, 'package.json')),
      'Original file in srcDir1 should be deleted'
    )
    assert.ok(
      !fs.existsSync(path.join(srcDir2, 'package.json')),
      'Original file in srcDir2 should be deleted'
    )
  })

  test('replaceFunctionReferences: updates file content correctly', () => {
    const testDir = path.join(tempRoot, 'replaceFunctionTest')
    fs.mkdirSync(testDir, { recursive: true })
    const testFile = path.join(testDir, 'index.js')
    const originalContent = `
      import something from "../../functions/src/utils";
      const ref = require('../functions/src/lib');
      const config = "../../functions/.pikku/config";
    `
    fs.writeFileSync(testFile, originalContent, 'utf-8')

    replaceFunctionReferences(testDir)

    const updatedContent = fs.readFileSync(testFile, 'utf-8')
    assert.ok(
      updatedContent.includes('./src/utils'),
      'Should rewrite root imports to the merged src directory'
    )
    assert.ok(
      updatedContent.includes('./src/lib'),
      'Should rewrite root require references to the merged src directory'
    )
    assert.ok(
      updatedContent.includes('./.pikku/config'),
      'Should rewrite functions/.pikku imports relative to the target root'
    )
  })

  test('replaceFunctionReferences: preserves correct relative imports for nested nextjs auth routes', () => {
    const testDir = path.join(tempRoot, 'replaceFunctionNestedNextjsTest')
    const routeFile = path.join(
      testDir,
      'app',
      'api',
      'auth',
      '[...all]',
      'route.ts'
    )
    fs.mkdirSync(path.dirname(routeFile), { recursive: true })
    fs.writeFileSync(
      routeFile,
      `
        import { auth } from '../../../../../functions/src/auth.js';
        import { createSingletonServices } from '../../../../../functions/src/services.js';
      `,
      'utf-8'
    )

    replaceFunctionReferences(testDir)

    const updatedContent = fs.readFileSync(routeFile, 'utf-8')
    assert.ok(
      updatedContent.includes('../../../../src/auth.js'),
      'Should rewrite auth imports relative to the nested route file'
    )
    assert.ok(
      updatedContent.includes('../../../../src/services.js'),
      'Should rewrite services imports relative to the nested route file'
    )
  })

  /**
   * A runtime template points `#pikku` at the functions template next door,
   * because in the monorepo that is where the generated output lives. Once the
   * two are merged into one project it lives locally, so the alias has to land
   * on `./.pikku` — on both sides, since the inspector reads only `paths` and
   * Node reads only `imports`.
   */
  test('replaceFunctionReferences: retargets the #pikku alias onto the merged project', () => {
    const testDir = path.join(tempRoot, 'aliasRetarget')
    fs.mkdirSync(testDir, { recursive: true })
    fs.writeFileSync(
      path.join(testDir, 'package.json'),
      JSON.stringify({
        imports: {
          '#pikku/*.js': '../functions/.pikku/*.ts',
          '#pikku/*': '../functions/.pikku/*/index.ts',
        },
      }),
      'utf-8'
    )
    fs.writeFileSync(
      path.join(testDir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          paths: {
            '#pikku/*.js': ['../functions/.pikku/*.ts'],
            '#pikku/*': ['../functions/.pikku/*/index.ts'],
          },
        },
      }),
      'utf-8'
    )

    replaceFunctionReferences(testDir)

    const pkg = JSON.parse(
      fs.readFileSync(path.join(testDir, 'package.json'), 'utf-8')
    )
    assert.deepStrictEqual(pkg.imports, {
      '#pikku/*.js': './.pikku/*.ts',
      '#pikku/*': './.pikku/*/index.ts',
    })

    const tsconfig = JSON.parse(
      fs.readFileSync(path.join(testDir, 'tsconfig.json'), 'utf-8')
    )
    assert.deepStrictEqual(tsconfig.compilerOptions.paths, {
      '#pikku/*.js': ['./.pikku/*.ts'],
      '#pikku/*': ['./.pikku/*/index.ts'],
    })
  })

  test('cleanTSConfig: removes extends', () => {
    const testDir = path.join(tempRoot, 'tsconfigTest')
    fs.mkdirSync(testDir, { recursive: true })
    const tsconfigPath = path.join(testDir, 'tsconfig.json')
    const tsconfig = {
      extends: './base.json',
      include: ['**/*'],
      compilerOptions: { target: 'ES6' },
    }
    fs.writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2), 'utf-8')

    cleanTSConfig(testDir)

    const updatedConfig = JSON.parse(fs.readFileSync(tsconfigPath, 'utf-8'))
    assert.ok(!('extends' in updatedConfig), '"extends" should be removed')
    assert.deepStrictEqual(
      updatedConfig.compilerOptions,
      { target: 'ES6' },
      'Other properties should remain unchanged'
    )
  })

  test('removeFunctionsOnlyFiles: removes the runtime script harness', () => {
    const testDir = path.join(tempRoot, 'functionsOnlyFilesTest')
    const scriptsDir = path.join(testDir, 'scripts')
    fs.mkdirSync(scriptsDir, { recursive: true })
    fs.writeFileSync(path.join(scriptsDir, 'test-runtime.ts'), '', 'utf-8')

    removeFunctionsOnlyFiles(testDir)

    assert.ok(!fs.existsSync(scriptsDir), 'scripts directory should be removed')
  })

  test('wranglerChanges: updates wranger.toml file content', () => {
    const testDir = path.join(tempRoot, 'wranglerTest')
    fs.mkdirSync(testDir, { recursive: true })
    const wranglerPath = path.join(testDir, 'wrangler.toml')
    const originalContent =
      'compatibility_date = "2020-01-01"\nservice = "pikku-cloudflare-workers"\nanother = "pikku-cloudflare-websockets"'

    fs.writeFileSync(wranglerPath, originalContent, 'utf-8')
    const appName = 'myApp'

    wranglerChanges(testDir, appName)

    const updatedContent = fs.readFileSync(wranglerPath, 'utf-8')
    // The template's pinned date must survive: today's date is newer than any
    // released workerd supports, so stamping it breaks `wrangler dev` outright.
    assert.ok(
      updatedContent.includes('compatibility_date = "2020-01-01"'),
      'compatibility_date should be left as the template pinned it'
    )
    assert.ok(
      updatedContent.includes(appName),
      'service name should be updated to appName'
    )
  })

  test('serverlessChanges: updates serverless.yml file content', () => {
    const testDir = path.join(tempRoot, 'serverlessTest')
    fs.mkdirSync(testDir, { recursive: true })
    const serverlessPath = path.join(testDir, 'serverless.yml')
    // Use a JSON string for testing purposes.
    const originalContent = JSON.stringify(
      'service: pikku-serverless-example\nservice: pikku-serverless-ws-example\narn:aws:iam::014498637088:policy/PikkuServerlessDB'
    )
    fs.writeFileSync(serverlessPath, originalContent, 'utf-8')

    const appName = 'myServerlessApp'
    serverlessChanges(testDir, appName)

    const updatedContent = fs.readFileSync(serverlessPath, 'utf-8')
    assert.ok(
      updatedContent.includes(`service: ${appName}`),
      'service name should be updated'
    )
    assert.ok(
      updatedContent.includes(
        'arn:aws:iam::<account_id>:policy/<database-policy>'
      ),
      'policy ARN should be updated'
    )
  })

  test('ensureLintSetup: adds config and lint script, keeps existing ones', () => {
    const testDir = path.join(tempRoot, 'lintSetup')
    fs.mkdirSync(testDir, { recursive: true })
    const pkgPath = path.join(testDir, 'package.json')
    fs.writeFileSync(
      pkgPath,
      JSON.stringify({ scripts: { build: 'tsc' }, devDependencies: { x: '1' } })
    )
    const configPath = path.join(testDir, 'bunfig.toml')
    fs.writeFileSync(configPath, '[install]\nexact = true\n')

    ensureLintSetup(testDir)
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'))
    assert.equal(pkg.scripts.lint, 'bun lint')
    assert.equal(pkg.scripts.build, 'tsc')
    assert.deepEqual(pkg.devDependencies, { x: '1' })
    const config = parseToml(fs.readFileSync(configPath, 'utf-8')) as any
    assert.equal(config.install.exact, true)
    assert.equal(config.lint.typeAware, true)
    assert.equal(config.lint.rules['typescript/no-misused-promises'], 'error')
    assert.equal(config.lint.rules['typescript/no-floating-promises'], 'error')
    assert.ok(config.lint.rules['no-restricted-imports'])
    assert.ok(config.lint.rules['no-restricted-properties'])
    assert.ok(config.lint.overrides[0].files.includes('**/start.ts'))

    // second run, and a user-owned section: nothing is overwritten
    fs.writeFileSync(configPath, '[lint]\ntypeAware = false\n')
    ensureLintSetup(testDir)
    assert.equal(
      fs.readFileSync(configPath, 'utf-8'),
      '[lint]\ntypeAware = false\n'
    )
    assert.deepEqual(JSON.parse(fs.readFileSync(pkgPath, 'utf-8')), pkg)
  })

  test('updatePackageJSONScripts: pins the bun this repository is tested with', () => {
    const testDir = path.join(tempRoot, 'testBunVersion')
    fs.mkdirSync(testDir, { recursive: true })
    const file = path.join(testDir, 'package.json')
    fs.writeFileSync(file, JSON.stringify({ name: 'oldName', scripts: {} }))

    updatePackageJSONScripts(testDir, 'newApp', 'bun', ['http'])

    const root = path.join(import.meta.dirname, '../../../package.json')
    const read = (p: string) => JSON.parse(fs.readFileSync(p, 'utf-8'))
    assert.equal(read(file).packageManager, read(root).packageManager)
  })

  test('updatePackageJSONScripts: updates package.json content', () => {
    const testDir = path.join(tempRoot, 'pkgjsonTest')
    fs.mkdirSync(testDir, { recursive: true })
    const pkgPath = path.join(testDir, 'package.json')
    const pkgContent = {
      scripts: {
        build: 'npm run build',
        tsc: 'tsc',
        ncu: 'ncu',
      },
      name: 'oldName',
    }
    fs.writeFileSync(pkgPath, JSON.stringify(pkgContent, null, 2), 'utf-8')

    updatePackageJSONScripts(testDir, 'newApp', 'yarn', ['http'])

    const updatedPackage = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'))
    assert.strictEqual(
      updatedPackage.name,
      'newApp',
      'Package name should be updated'
    )
    assert.ok(
      !('tsc' in updatedPackage.scripts),
      'tsc script should be removed'
    )
    assert.ok(
      !('ncu' in updatedPackage.scripts),
      'ncu script should be removed'
    )
    // Verify that "npm run" was replaced with "yarn run" in build script
    assert.ok(
      updatedPackage.scripts.build.includes('yarn run'),
      'build script should be updated'
    )

    // Verify test script is constructed correctly for http-only template
    assert.strictEqual(
      updatedPackage.scripts.test,
      'bash run-tests.sh --http',
      'test script should be bash run-tests.sh for http-only template'
    )
  })

  test('filterFilesByFeatures: drops workflow wirings from templates without workflows', () => {
    const testDir = path.join(tempRoot, 'filterFlowTest')
    const wiringsDir = path.join(testDir, 'src', 'wirings')
    fs.mkdirSync(wiringsDir, { recursive: true })
    const flow = path.join(wiringsDir, 'todo-review.flow.ts')

    fs.writeFileSync(flow, '// flow')
    filterFilesByFeatures(testDir, ['workflows'])
    assert.ok(fs.existsSync(flow), 'kept for a workflows template')

    filterFilesByFeatures(testDir, ['http'])
    assert.ok(!fs.existsSync(flow), 'removed without workflows')
  })

  test('filterFilesByFeatures: removes files not supported by template features', () => {
    const testDir = path.join(tempRoot, 'filterFeaturesTest')
    const functionsDir = path.join(testDir, 'src', 'functions')
    const wiringsDir = path.join(testDir, 'src', 'wirings')
    const servicesDir = path.join(testDir, 'src', 'services')
    fs.mkdirSync(functionsDir, { recursive: true })
    fs.mkdirSync(wiringsDir, { recursive: true })
    fs.mkdirSync(servicesDir, { recursive: true })

    // Create test files in functions directory
    const functionFiles = [
      'todos.functions.ts',
      'auth.functions.ts',
      'channel.functions.ts',
      'mcp.functions.ts',
      'queue.functions.ts',
      'scheduled.functions.ts',
      'sse.functions.ts',
    ]

    functionFiles.forEach((file) => {
      fs.writeFileSync(path.join(functionsDir, file), `// ${file} content`)
    })

    // Create test files in wirings directory
    const wiringFiles = [
      'todos.wiring.ts',
      'channel.wiring.ts',
      'mcp.wiring.ts',
    ]

    wiringFiles.forEach((file) => {
      fs.writeFileSync(path.join(wiringsDir, file), `// ${file} content`)
    })

    // Create services file
    fs.writeFileSync(
      path.join(servicesDir, 'store.service.ts'),
      '// services content'
    )

    // Test filtering for HTTP-only template
    filterFilesByFeatures(testDir, ['http'])

    // Check which files remain in functions
    const remainingFunctions = fs.readdirSync(functionsDir)

    // Should keep HTTP-related files (todos.*, auth.*)
    assert.ok(
      remainingFunctions.includes('todos.functions.ts'),
      'Todos functions should remain'
    )
    assert.ok(
      remainingFunctions.includes('auth.functions.ts'),
      'Auth functions should remain'
    )

    // Should remove non-HTTP files
    assert.ok(
      !remainingFunctions.includes('channel.functions.ts'),
      'Channel functions should be removed'
    )
    assert.ok(
      !remainingFunctions.includes('mcp.functions.ts'),
      'MCP functions should be removed'
    )
    assert.ok(
      !remainingFunctions.includes('queue.functions.ts'),
      'Queue functions should be removed'
    )
    assert.ok(
      !remainingFunctions.includes('scheduled.functions.ts'),
      'Scheduled functions should be removed'
    )

    // Check wirings directory
    const remainingWirings = fs.readdirSync(wiringsDir)
    assert.ok(
      remainingWirings.includes('todos.wiring.ts'),
      'Todos wiring should remain'
    )
    assert.ok(
      !remainingWirings.includes('channel.wiring.ts'),
      'Channel wiring should be removed'
    )
    assert.ok(
      !remainingWirings.includes('mcp.wiring.ts'),
      'MCP wiring should be removed'
    )

    // Services should be untouched
    const remainingServices = fs.readdirSync(servicesDir)
    assert.ok(
      remainingServices.includes('store.service.ts'),
      'Services should always remain'
    )
  })

  test('filterFilesByFeatures: keeps channel files for channel template', () => {
    const testDir = path.join(tempRoot, 'filterChannelTest')
    const functionsDir = path.join(testDir, 'src', 'functions')
    const wiringsDir = path.join(testDir, 'src', 'wirings')
    fs.mkdirSync(functionsDir, { recursive: true })
    fs.mkdirSync(wiringsDir, { recursive: true })

    // Create test files in functions
    const functionFiles = [
      'todos.functions.ts',
      'channel.functions.ts',
      'auth.functions.ts',
      'mcp.functions.ts',
      'queue.functions.ts',
    ]

    functionFiles.forEach((file) => {
      fs.writeFileSync(path.join(functionsDir, file), `// ${file} content`)
    })

    // Create test files in wirings
    const wiringFiles = [
      'channel.wiring.ts',
      'mcp.wiring.ts',
      'queue.wiring.ts',
    ]

    wiringFiles.forEach((file) => {
      fs.writeFileSync(path.join(wiringsDir, file), `// ${file} content`)
    })

    // Test filtering for channel-only template
    filterFilesByFeatures(testDir, ['channel'])

    // Check which files remain in functions
    const remainingFunctions = fs.readdirSync(functionsDir)

    // Should keep channel files
    assert.ok(
      remainingFunctions.includes('channel.functions.ts'),
      'Channel functions should remain'
    )

    // Should keep todos files (channel depends on todos per FILE_FEATURE_MAPPING)
    assert.ok(
      remainingFunctions.includes('todos.functions.ts'),
      'Todos functions should remain (channel depends on todos)'
    )

    // Should keep auth files (channel wirings use auth functions per FILE_FEATURE_MAPPING)
    assert.ok(
      remainingFunctions.includes('auth.functions.ts'),
      'Auth functions should remain (channel uses auth)'
    )

    // Should remove mcp and queue files (not in channel features)
    assert.ok(
      !remainingFunctions.includes('mcp.functions.ts'),
      'MCP functions should be removed'
    )
    assert.ok(
      !remainingFunctions.includes('queue.functions.ts'),
      'Queue functions should be removed'
    )

    // Check wirings
    const remainingWirings = fs.readdirSync(wiringsDir)
    assert.ok(
      remainingWirings.includes('channel.wiring.ts'),
      'Channel wiring should remain'
    )
    assert.ok(
      !remainingWirings.includes('mcp.wiring.ts'),
      'MCP wiring should be removed'
    )
    assert.ok(
      !remainingWirings.includes('queue.wiring.ts'),
      'Queue wiring should be removed'
    )
  })

  test('filterFilesByFeatures: removes workflow files when workflows not supported', () => {
    const testDir = path.join(tempRoot, 'filterWorkflowTest')
    const functionsDir = path.join(testDir, 'src', 'functions')
    const wiringsDir = path.join(testDir, 'src', 'wirings')
    const clientDir = path.join(testDir, 'client')
    fs.mkdirSync(functionsDir, { recursive: true })
    fs.mkdirSync(wiringsDir, { recursive: true })
    fs.mkdirSync(clientDir, { recursive: true })

    // Create workflow and HTTP files in functions directory
    const functionFiles = [
      'workflow.functions.ts',
      'todos.functions.ts',
      'auth.functions.ts',
    ]

    functionFiles.forEach((file) => {
      fs.writeFileSync(path.join(functionsDir, file), `// ${file} content`)
    })

    // Create workflow and HTTP files in wirings directory
    const wiringFiles = ['workflow.wiring.ts', 'todos.wiring.ts']

    wiringFiles.forEach((file) => {
      fs.writeFileSync(path.join(wiringsDir, file), `// ${file} content`)
    })

    // Create workflow files in client directory
    const clientFiles = ['http-fetch.ts', 'websocket.ts']

    clientFiles.forEach((file) => {
      fs.writeFileSync(path.join(clientDir, file), `// ${file} content`)
    })

    // Test filtering for HTTP-only template (no workflows support)
    filterFilesByFeatures(testDir, ['http'])

    // Check which files remain in functions
    const remainingFunctions = fs.readdirSync(functionsDir)

    // Should keep HTTP files (todos.*, auth.*)
    assert.ok(
      remainingFunctions.includes('todos.functions.ts'),
      'Todos functions should remain'
    )
    assert.ok(
      remainingFunctions.includes('auth.functions.ts'),
      'Auth functions should remain'
    )

    // Should remove workflow files
    assert.ok(
      !remainingFunctions.includes('workflow.functions.ts'),
      'workflow.functions.ts should be removed'
    )

    // Check wirings
    const remainingWirings = fs.readdirSync(wiringsDir)
    assert.ok(
      remainingWirings.includes('todos.wiring.ts'),
      'Todos wiring should remain'
    )
    assert.ok(
      !remainingWirings.includes('workflow.wiring.ts'),
      'workflow.wiring.ts should be removed'
    )

    // Check which files remain in client
    const remainingClientFiles = fs.readdirSync(clientDir)

    // Should keep HTTP fetch
    assert.ok(
      remainingClientFiles.includes('http-fetch.ts'),
      'HTTP fetch client should remain'
    )

    // Should remove websocket (channel feature)
    assert.ok(
      !remainingClientFiles.includes('websocket.ts'),
      'websocket.ts should be removed'
    )
  })

  test('filterFilesByFeatures: keeps workflow files when workflows supported', () => {
    const testDir = path.join(tempRoot, 'filterWorkflowKeepTest')
    const functionsDir = path.join(testDir, 'src', 'functions')
    const wiringsDir = path.join(testDir, 'src', 'wirings')
    const clientDir = path.join(testDir, 'client')
    fs.mkdirSync(functionsDir, { recursive: true })
    fs.mkdirSync(wiringsDir, { recursive: true })
    fs.mkdirSync(clientDir, { recursive: true })

    // Create workflow and HTTP files in functions directory
    const functionFiles = [
      'workflow.functions.ts',
      'todos.functions.ts',
      'channel.functions.ts',
    ]

    functionFiles.forEach((file) => {
      fs.writeFileSync(path.join(functionsDir, file), `// ${file} content`)
    })

    // Create workflow and HTTP files in wirings directory
    const wiringFiles = [
      'workflow.wiring.ts',
      'todos.wiring.ts',
      'channel.wiring.ts',
    ]

    wiringFiles.forEach((file) => {
      fs.writeFileSync(path.join(wiringsDir, file), `// ${file} content`)
    })

    // Create client files
    const clientFiles = ['http-fetch.ts', 'websocket.ts']

    clientFiles.forEach((file) => {
      fs.writeFileSync(path.join(clientDir, file), `// ${file} content`)
    })

    // Test filtering for workflows template (http + workflows support)
    filterFilesByFeatures(testDir, ['http', 'workflows'])

    // Check which files remain in functions
    const remainingFunctions = fs.readdirSync(functionsDir)

    // Should keep HTTP and workflow files
    assert.ok(
      remainingFunctions.includes('todos.functions.ts'),
      'Todos functions should remain'
    )
    assert.ok(
      remainingFunctions.includes('workflow.functions.ts'),
      'workflow.functions.ts should remain'
    )

    // Should remove channel files
    assert.ok(
      !remainingFunctions.includes('channel.functions.ts'),
      'Channel functions should be removed'
    )

    // Check wirings
    const remainingWirings = fs.readdirSync(wiringsDir)
    assert.ok(
      remainingWirings.includes('todos.wiring.ts'),
      'Todos wiring should remain'
    )
    assert.ok(
      remainingWirings.includes('workflow.wiring.ts'),
      'workflow.wiring.ts should remain'
    )
    assert.ok(
      !remainingWirings.includes('channel.wiring.ts'),
      'Channel wiring should be removed'
    )

    // Check which files remain in client
    const remainingClientFiles = fs.readdirSync(clientDir)

    // Should keep HTTP fetch
    assert.ok(
      remainingClientFiles.includes('http-fetch.ts'),
      'HTTP fetch client should remain'
    )

    // Should remove websocket (channel feature)
    assert.ok(
      !remainingClientFiles.includes('websocket.ts'),
      'websocket.ts should be removed'
    )
  })
})

/**
 * A template download is one fetch against api.github.com, and a 504 from it
 * failed the whole scaffold — which in CI reads as a broken pull request
 * rather than as the blip it was. Retrying is only safe if a genuinely missing
 * template still fails at once: a 404 for a branch that was deleted is an
 * answer, not an outage, and burning three attempts on it turns a clear error
 * into a slow one.
 */
describe('retrying a transient download', () => {
  test('a gateway timeout is retried and the later attempt is the result', async () => {
    let attempts = 0

    const result = await withNetworkRetry(
      async () => {
        attempts++
        if (attempts < 3) {
          throw new Error(
            'Failed to download https://api.github.com/repos/pikkujs/pikku/tarball/main: 504 Gateway Timeout'
          )
        }
        return 'downloaded'
      },
      { attempts: 3, delayMs: 0 }
    )

    assert.equal(result, 'downloaded')
    assert.equal(attempts, 3)
  })

  test("a postinstall's failed fetch is transient too", () => {
    assert.equal(
      isTransientNetworkError(
        new Error('Error fetching release: fetch failed')
      ),
      true
    )
    assert.equal(isTransientNetworkError(new Error('read ECONNRESET')), true)
    assert.equal(
      isTransientNetworkError(new Error('503 Service Unavailable')),
      true
    )
  })

  test('a missing template fails on the first attempt', async () => {
    let attempts = 0

    await assert.rejects(
      withNetworkRetry(
        async () => {
          attempts++
          throw new Error(
            'Failed to download https://api.github.com/repos/pikkujs/pikku/tarball/gone: 404 Not Found'
          )
        },
        { attempts: 3, delayMs: 0 }
      ),
      /404 Not Found/
    )
    assert.equal(attempts, 1)
  })

  test('the last error survives when every attempt is transient', async () => {
    let attempts = 0

    await assert.rejects(
      withNetworkRetry(
        async () => {
          attempts++
          throw new Error(`502 Bad Gateway (attempt ${attempts})`)
        },
        { attempts: 3, delayMs: 0 }
      ),
      /attempt 3/
    )
    assert.equal(attempts, 3)
  })
})

describe('cleanPikkuConfig', () => {
  const run = (config: Record<string, unknown>) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pikku-clean-config-'))
    try {
      fs.writeFileSync(
        path.join(dir, 'pikku.config.json'),
        JSON.stringify(config)
      )
      cleanPikkuConfig(dir, [])
      return JSON.parse(
        fs.readFileSync(path.join(dir, 'pikku.config.json'), 'utf-8')
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }

  test('a copy no longer points its root and tsconfig at the shared ../functions project', () => {
    const out = run({
      rootDir: '../functions',
      tsconfig: '../functions/tsconfig.json',
    })
    assert.equal(out.rootDir, undefined)
    assert.equal(out.tsconfig, './tsconfig.json')
  })

  test('a rootDir or tsconfig that is the project own is left alone', () => {
    const out = run({ rootDir: './app', tsconfig: './tsconfig.build.json' })
    assert.equal(out.rootDir, './app')
    assert.equal(out.tsconfig, './tsconfig.build.json')
  })
})
