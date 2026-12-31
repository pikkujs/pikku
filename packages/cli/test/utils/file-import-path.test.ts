import { strict as assert } from 'assert'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { getFileImportRelativePath } from '../../src/utils/file-import-path.js'

describe('getFileImportRelativePath', () => {
  test('should return relative path for files in same directory', () => {
    const from = '/project/src/file1.ts'
    const to = '/project/src/file2.ts'
    const packageMappings = {}

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, './file2.js')
  })

  test('should return relative path for files in different directories', () => {
    const from = '/project/src/file1.ts'
    const to = '/project/lib/file2.ts'
    const packageMappings = {}

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '../lib/file2.js')
  })

  test('should use package mapping when files are in different packages', () => {
    const from = '/project/packages/app/src/file1.ts'
    const to = '/project/packages/sdk/src/file2.ts'
    const packageMappings = {
      'packages/sdk': '@myorg/sdk',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '@myorg/sdk/src/file2.js')
  })

  test('should NOT use package mapping when files are in same package', () => {
    const from = '/project/packages/sdk/src/file1.ts'
    const to = '/project/packages/sdk/lib/file2.ts'
    const packageMappings = {
      'packages/sdk': '@myorg/sdk',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '../lib/file2.js')
  })

  test('should use package mapping when only target file is in mapped package', () => {
    const from = '/project/apps/web/src/file1.ts'
    const to = '/project/packages/sdk/src/file2.ts'
    const packageMappings = {
      'packages/sdk': '@myorg/sdk',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '@myorg/sdk/src/file2.js')
  })

  test('should handle multiple package mappings correctly', () => {
    const from = '/project/packages/app/src/file1.ts'
    const to = '/project/packages/utils/src/file2.ts'
    const packageMappings = {
      'packages/app': '@myorg/app',
      'packages/utils': '@myorg/utils',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '@myorg/utils/src/file2.js')
  })

  test('should preserve relative path when both files are in same package directory', () => {
    const from = '/project/packages/sdk/src/components/file1.ts'
    const to = '/project/packages/sdk/src/utils/file2.ts'
    const packageMappings = {
      'packages/sdk': '@myorg/sdk',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '../utils/file2.js')
  })

  test('should work with nested package structures', () => {
    const from = '/project/packages/app/src/file1.ts'
    const to = '/project/packages/app/lib/nested/file2.ts'
    const packageMappings = {
      'packages/app': '@myorg/app',
      'packages/sdk': '@myorg/sdk',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '../lib/nested/file2.js')
  })

  test('should handle complex path structures', () => {
    const from =
      '/Users/user/project/workspace-starter/packages/sdk/.pikku/pikku-fetch.gen.ts'
    const to =
      '/Users/user/project/workspace-starter/packages/functions/.pikku/http/pikku-http-routes-map.gen.d.ts'
    const packageMappings = {
      'packages/sdk': '@workspace/sdk',
      'packages/functions': '@workspace/functions',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(
      result,
      '@workspace/functions/.pikku/http/pikku-http-routes-map.gen.d.js'
    )
  })

  test('should handle empty package mappings', () => {
    const from = '/project/src/file1.ts'
    const to = '/project/lib/file2.ts'
    const packageMappings = {}

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '../lib/file2.js')
  })

  test('should replace .ts extension with .js', () => {
    const from = '/project/src/file1.ts'
    const to = '/project/src/file2.tsx'
    const packageMappings = {}

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, './file2.tsx'.replace('.ts', '.js'))
  })

  test('should strip everything before and including node_modules/', () => {
    const from =
      '/project/packages/functions/.pikku/http/pikku-http-routes-map.gen.d.ts'
    const to =
      '/project/packages/functions/../../../../node_modules/@pikku/core/dist/types/core.types.d.ts'
    const packageMappings = {}

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '@pikku/core/dist/types/core.types')
  })

  // An isolated store (bun's node_modules/.bun, pnpm's node_modules/.pnpm)
  // nests a second node_modules inside the first, so the package specifier
  // follows the *last* separator rather than the first.
  test('should read the package name from the innermost node_modules', () => {
    const from =
      '/project/packages/addon/console/.pikku/addon/rpc/pikku-rpc-wirings-map.gen.d.ts'
    const to =
      '/project/node_modules/.bun/@types+json-schema@7.0.15/node_modules/@types/json-schema/index.d.ts'

    const result = getFileImportRelativePath(from, to, {})

    assert.strictEqual(result, 'json-schema')
  })

  test('should handle node_modules path with package mappings', () => {
    const from = '/project/packages/app/src/file1.ts'
    const to = '/project/packages/app/node_modules/@myorg/utils/dist/utils.d.ts'
    const packageMappings = {
      'packages/app': '@myorg/app',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '@myorg/utils/dist/utils')
  })

  test('should handle dot key in packageMappings without corrupting path', () => {
    const from = '/project/e2e/packages/functions/src/pikku/agent.wiring.gen.ts'
    const to = '/project/e2e/.pikku/pikku-types.gen.ts'
    const packageMappings = {
      '.': '@pikku/e2e',
      'packages/functions': '@pikku/e2e-functions',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    // '.' key should be skipped — use relative path instead of package mapping
    assert.strictEqual(result, '../../../../.pikku/pikku-types.gen.js')
  })

  test('should handle dot key when both files are in same specific package', () => {
    const from = '/project/e2e/packages/functions/src/pikku/agent.wiring.gen.ts'
    const to = '/project/e2e/packages/functions/src/pikku/pikku-types.gen.ts'
    const packageMappings = {
      '.': '@pikku/e2e',
      'packages/functions': '@pikku/e2e-functions',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, './pikku-types.gen.js')
  })

  test('should handle deeply nested node_modules paths', () => {
    const from =
      '/Users/user/project/workspace-starter/packages/functions/.pikku/http/pikku-http-routes-map.gen.d.ts'
    const to =
      '/Users/user/project/workspace-starter/packages/functions/../../../../node_modules/@pikku/core/dist/types/core.types.d.ts'
    const packageMappings = {
      'packages/functions': '@workspace/functions',
    }

    const result = getFileImportRelativePath(from, to, packageMappings)

    assert.strictEqual(result, '@pikku/core/dist/types/core.types')
  })

  // The bootstrap zero state records core's types as `typePath: '@pikku/core'`
  // — a specifier, not a path — while every other producer of that field
  // supplies a real file. Relativising one produces a directory that does not
  // exist (`../../@pikku/core`), extensionless, which nodenext rejects.
  test('should leave a bare package specifier alone', () => {
    const from = '/project/packages/addon/.pikku/cli/pikku-cli-types.gen.ts'

    assert.strictEqual(
      getFileImportRelativePath(from, '@pikku/core', {}),
      '@pikku/core'
    )
  })

  test('should leave a bare specifier alone regardless of package mappings', () => {
    const from = '/project/packages/addon/.pikku/cli/pikku-cli-types.gen.ts'
    const packageMappings = { 'packages/addon': '@myorg/addon' }

    assert.strictEqual(
      getFileImportRelativePath(from, '@pikku/core/services', packageMappings),
      '@pikku/core/services'
    )
    assert.strictEqual(
      getFileImportRelativePath(from, 'zod', packageMappings),
      'zod'
    )
  })

  /**
   * A workspace sibling is not under node_modules, so the generated map reaches
   * it by climbing out of the package — `../../../../core/dist/services/…`, a
   * path that exists in the checkout and in no tarball. The public subpath that
   * re-exports the symbol is not derivable from the internal one, so the mapping
   * key is the file itself and the value is the specifier to emit.
   */
  test('should map a workspace sibling file onto the subpath that re-exports it', () => {
    const from = '/project/packages/addon/pikku-console/.pikku/rpc/map.gen.d.ts'
    const packageMappings = {
      'core/dist/services/audit-service.d.ts': '@pikku/core/services',
      'core/dist/types/core.types.d.ts': '@pikku/core',
    }

    assert.strictEqual(
      getFileImportRelativePath(
        from,
        '/project/packages/core/dist/services/audit-service.d.ts',
        packageMappings
      ),
      '@pikku/core/services'
    )
    assert.strictEqual(
      getFileImportRelativePath(
        from,
        '/project/packages/core/dist/types/core.types.d.ts',
        packageMappings
      ),
      '@pikku/core'
    )
  })

  test('should still relativise a path that merely lacks a leading dot', () => {
    const from = '/project/src/file1.ts'
    const to = '/project/src/nested/file2.ts'

    assert.strictEqual(
      getFileImportRelativePath(from, to, {}),
      './nested/file2.js'
    )
  })

  test('imports a built package declaration through its exported subpath', () => {
    const root = mkdtempSync(join(tmpdir(), 'pikku-exports-'))
    const core = join(root, 'packages', 'core')
    mkdirSync(join(core, 'dist', 'wirings', 'trigger'), { recursive: true })
    writeFileSync(
      join(core, 'package.json'),
      JSON.stringify({
        name: '@pikku/core',
        exports: {
          '.': './dist/index.js',
          './trigger': './dist/wirings/trigger/index.js',
        },
      })
    )
    const to = join(core, 'dist', 'wirings', 'trigger', 'types.d.ts')

    assert.strictEqual(
      getFileImportRelativePath(
        join(root, 'app', '.pikku', 'rpc.gen.d.ts'),
        to,
        {}
      ),
      '@pikku/core/trigger'
    )
  })

  test('imports a declaration that is an entry of its own through that entry', () => {
    const root = mkdtempSync(join(tmpdir(), 'pikku-exports-'))
    const lib = join(root, 'packages', 'lib')
    mkdirSync(join(lib, 'dist'), { recursive: true })
    writeFileSync(
      join(lib, 'package.json'),
      JSON.stringify({
        name: '@acme/lib',
        exports: {
          '.': './dist/index.js',
          './library': './dist/library.js',
          './paths': { types: './dist/paths.d.ts', import: './dist/paths.js' },
        },
      })
    )
    const from = join(root, 'app', '.pikku', 'rpc.gen.d.ts')
    const imported = (file: string) =>
      getFileImportRelativePath(from, join(lib, 'dist', file), {})

    assert.strictEqual(imported('library.d.ts'), '@acme/lib/library')
    assert.strictEqual(imported('paths.d.ts'), '@acme/lib/paths')
    assert.strictEqual(imported('other.d.ts'), '@acme/lib')
  })

  test('reads top-level condition keys as the package root', () => {
    const root = mkdtempSync(join(tmpdir(), 'pikku-exports-'))
    const pkg = join(root, 'packages', 'lib')
    mkdirSync(join(pkg, 'dist'), { recursive: true })
    writeFileSync(
      join(pkg, 'package.json'),
      JSON.stringify({
        name: '@acme/lib',
        exports: { types: './dist/index.d.ts', import: './dist/index.js' },
      })
    )

    assert.strictEqual(
      getFileImportRelativePath(
        join(root, 'app', '.pikku', 'rpc.gen.d.ts'),
        join(pkg, 'dist', 'types.d.ts'),
        {}
      ),
      '@acme/lib'
    )
  })
})
