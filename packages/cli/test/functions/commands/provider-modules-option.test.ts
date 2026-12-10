import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { resolveProvider } from '../../../src/functions/commands/deploy-apply.js'
import {
  PikkuProviderModulesOptionError,
  resolveProviderModules,
  splitProviderModule,
} from '../../../src/functions/commands/provider-modules-option.js'

const withDirs = async (
  run: (project: string, host: string) => Promise<void>
) => {
  const project = mkdtempSync(join(tmpdir(), 'pikku-provider-project-'))
  const host = mkdtempSync(join(tmpdir(), 'pikku-provider-host-'))
  try {
    await run(project, host)
  } finally {
    rmSync(project, { recursive: true, force: true })
    rmSync(host, { recursive: true, force: true })
  }
}

describe('--providerModules', () => {
  test('splits at the first =, so a path may contain one', () => {
    assert.deepEqual(splitProviderModule('cloudflare=/opt/a=b/index.js'), {
      name: 'cloudflare',
      module: '/opt/a=b/index.js',
    })
  })

  test('refuses an entry with no name, no module or no =', () => {
    for (const spec of [
      '',
      'cloudflare',
      'cloudflare=',
      '=/x.js',
      '1x=/x.js',
    ]) {
      assert.throws(
        () => splitProviderModule(spec),
        PikkuProviderModulesOptionError,
        spec
      )
    }
  })

  test('reads a relative path from the project root and keeps a package as given', async () => {
    await withDirs(async (project, host) => {
      writeFileSync(join(host, 'index.js'), '')
      assert.deepEqual(
        resolveProviderModules(
          [
            `cloudflare=${relative(project, join(host, 'index.js'))}`,
            'azure=@vendor/deploy-azure',
          ],
          project
        ),
        {
          cloudflare: join(host, 'index.js'),
          azure: '@vendor/deploy-azure',
        }
      )
    })
    assert.deepEqual(resolveProviderModules(undefined, '/work/project'), {})
  })

  test('refuses a path that does not exist, naming it', () => {
    assert.throws(
      () => resolveProviderModules(['cloudflare=/opt/hots/index.js'], '/p'),
      /\/opt\/hots\/index\.js does not exist/
    )
  })

  test('refuses the same provider twice', () => {
    assert.throws(
      () =>
        resolveProviderModules(
          ['cloudflare=@a/one', 'cloudflare=@b/two'],
          '/p'
        ),
      /names 'cloudflare' twice/
    )
  })

  test('loads a provider that lives outside the project and leaves the project untouched', async () => {
    await withDirs(async (project, host) => {
      const packageJson = JSON.stringify({ name: 'consumer', type: 'module' })
      writeFileSync(join(project, 'package.json'), packageJson)
      mkdirSync(join(host, 'dist'), { recursive: true })
      writeFileSync(
        join(host, 'dist', 'index.js'),
        `export const createAdapter = (options) => ({ name: 'host-cloudflare', options })\n`
      )

      const adapter: any = await resolveProvider(undefined, 'cloudflare', {
        projectDir: project,
        providerModules: resolveProviderModules(
          [`cloudflare=${join(host, 'dist', 'index.js')}`],
          project
        ),
      })

      assert.equal(adapter.name, 'host-cloudflare')
      assert.equal(
        readFileSync(join(project, 'package.json'), 'utf8'),
        packageJson
      )
    })
  })

  test('an override wins over deploy.providers and the others stay', async () => {
    await withDirs(async (project, host) => {
      writeFileSync(
        join(project, 'package.json'),
        JSON.stringify({ name: 'consumer', type: 'module' })
      )
      writeFileSync(
        join(host, 'index.js'),
        `export const createAdapter = () => ({ name: 'from-host' })\n`
      )
      writeFileSync(
        join(host, 'other.js'),
        `export const createAdapter = () => ({ name: 'other-from-host' })\n`
      )
      const config = {
        deploy: {
          providers: {
            cloudflare: '@pikku/not-installed',
            fake: join(host, 'other.js'),
          },
        },
      }

      const overridden: any = await resolveProvider(config, 'cloudflare', {
        projectDir: project,
        providerModules: { cloudflare: join(host, 'index.js') },
      })
      assert.equal(overridden.name, 'from-host')

      const kept: any = await resolveProvider(config, 'fake', {
        projectDir: project,
        providerModules: { cloudflare: join(host, 'index.js') },
      })
      assert.equal(kept.name, 'other-from-host')
    })
  })

  test('an override adds a provider the project does not list', async () => {
    await withDirs(async (project, host) => {
      writeFileSync(
        join(project, 'package.json'),
        JSON.stringify({ name: 'consumer', type: 'module' })
      )
      writeFileSync(
        join(host, 'index.js'),
        `export const createAdapter = () => ({ name: 'extra' })\n`
      )
      const adapter: any = await resolveProvider(
        { deploy: { providers: { standalone: '@pikku/deploy-standalone' } } },
        'extra',
        {
          projectDir: project,
          providerModules: { extra: join(host, 'index.js') },
        }
      )
      assert.equal(adapter.name, 'extra')
    })
  })

  test('without an override an unknown provider is still refused', async () => {
    await assert.rejects(
      resolveProvider(
        { deploy: { providers: { standalone: '@pikku/deploy-standalone' } } },
        'extra',
        {}
      ),
      /Unknown deploy provider: 'extra'/
    )
  })
})
