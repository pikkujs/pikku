import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  betterAuthGeneratedSecrets,
  declaredGeneratedSecrets,
  ensureDevSecrets,
  fillMissing,
  frontendEnv,
  missingRequiredSecrets,
  eachSecretNotIn,
  parseEnv,
  readEnvFile,
} from '../../../src/functions/commands/dev-env.js'
import { usesEnvFiles } from '../../../src/utils/uses-env-files.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'dev-env-'))
const fixed = (name: string, value = 'GENERATED') => ({
  name,
  generate: () => value,
})

describe('parseEnv', () => {
  test('reads KEY=value lines, strips quotes, skips comments', () => {
    assert.deepEqual(
      parseEnv('# c\nA=1\n  B = "two"\nC=\'three\'\n\nnot a line\nD=a=b'),
      { A: '1', B: 'two', C: 'three', D: 'a=b' }
    )
  })
})

describe('fillMissing', () => {
  test('never overwrites an existing value, even an empty string', () => {
    const target: Record<string, string | undefined> = { A: 'shell', E: '' }
    fillMissing(target, { A: 'file', B: 'file', E: 'file' })
    assert.deepEqual(target, { A: 'shell', B: 'file', E: '' })
  })
})

describe('frontendEnv', () => {
  test('frontend .env overrides root .env, and the shell beats both', () => {
    const dir = tmp()
    mkdirSync(join(dir, 'app'))
    writeFileSync(join(dir, 'app', '.env'), 'X=frontend\nY=frontend\n')
    const env = frontendEnv(
      { Y: 'shell' },
      { X: 'root', Y: 'root', Z: 'root' },
      join(dir, 'app')
    )
    assert.equal(env.X, 'frontend')
    assert.equal(env.Y, 'shell')
    assert.equal(env.Z, 'root')
  })
  test('a process value that only mirrors the root .env can be overridden by the frontend', () => {
    const dir = tmp()
    writeFileSync(join(dir, '.env'), 'X=frontend\n')
    const env = frontendEnv({ X: 'root' }, { X: 'root' }, dir)
    assert.equal(env.X, 'frontend')
  })
  test('works with no frontend .env', () => {
    assert.equal(frontendEnv({}, { Z: 'root' }, tmp()).Z, 'root')
  })
})

describe('ensureDevSecrets', () => {
  test('creates .env with the header and appends the secret', () => {
    const path = join(tmp(), '.env')
    const written = ensureDevSecrets(path, [fixed('BETTER_AUTH_SECRET')], {})
    assert.deepEqual(written, ['BETTER_AUTH_SECRET'])
    assert.equal(
      readFileSync(path, 'utf8'),
      '# Local development only — this file is gitignored and never deployed.\n' +
        '# Deployed stages get their own secrets injected by the platform.\n' +
        'BETTER_AUTH_SECRET=GENERATED\n'
    )
  })
  test('adds the missing newline before appending and keeps existing lines', () => {
    const path = join(tmp(), '.env')
    writeFileSync(path, 'FOO=bar')
    ensureDevSecrets(path, [fixed('S')], {})
    assert.equal(readFileSync(path, 'utf8'), 'FOO=bar\nS=GENERATED\n')
  })
  test('never overwrites a secret already in the file, with spacing or empty', () => {
    const path = join(tmp(), '.env')
    writeFileSync(path, '  S = keep\nT=\n')
    assert.deepEqual(ensureDevSecrets(path, [fixed('S'), fixed('T')], {}), [])
    assert.equal(readFileSync(path, 'utf8'), '  S = keep\nT=\n')
  })
  test('leaves a secret alone when the process environment already supplies it', () => {
    const path = join(tmp(), '.env')
    writeFileSync(path, '')
    assert.deepEqual(ensureDevSecrets(path, [fixed('S')], { S: 'shell' }), [])
  })
  test('writes nothing, not even the file, when there is nothing to generate', () => {
    const path = join(tmp(), '.env')
    assert.deepEqual(ensureDevSecrets(path, [], {}), [])
    assert.throws(() => readFileSync(path))
  })
  test('only appends the ones that are missing', () => {
    const path = join(tmp(), '.env')
    writeFileSync(path, 'A=1\n')
    assert.deepEqual(ensureDevSecrets(path, [fixed('A'), fixed('B')], {}), [
      'B',
    ])
  })
})

describe('generated secrets', () => {
  test('Better Auth secrets are 32 random bytes in base64', () => {
    const [secret] = betterAuthGeneratedSecrets(['BETTER_AUTH_SECRET'])
    const a = secret!.generate()
    assert.equal(Buffer.from(a, 'base64').length, 32)
    assert.notEqual(a, secret!.generate())
  })
  test('a declared secret with generate is hex of its size, others are skipped', () => {
    const secrets = declaredGeneratedSecrets([
      { secretId: 'A', generate: { size: 16 } },
      { secretId: 'B' },
    ])
    assert.deepEqual(
      secrets.map((s) => s.name),
      ['A']
    )
    assert.match(secrets[0]!.generate(), /^[0-9a-f]{32}$/)
  })
})

describe('missingRequiredSecrets', () => {
  test('reports required, non-generatable, unset secrets once', () => {
    const missing = missingRequiredSecrets(
      [
        { secretId: 'API_KEY' },
        { secretId: 'API_KEY' },
        { secretId: 'OPT', optional: true },
        { secretId: 'GEN', generate: { size: 16 } },
        { secretId: 'BETTER_AUTH_SECRET' },
        { secretId: 'SET' },
      ],
      { SET: 'x' },
      [fixed('BETTER_AUTH_SECRET')]
    )
    assert.deepEqual(missing, ['API_KEY'])
  })
})

describe('eachSecretNotIn', () => {
  const missingFrom = async (
    hasSecret: ((name: string) => Promise<boolean>) | undefined,
    names: string[]
  ) => {
    const missing: string[] = []
    const all = eachSecretNotIn(hasSecret && { hasSecret }, names, (name) =>
      missing.push(name)
    )
    await Promise.race([all, new Promise((done) => setTimeout(done, 20))])
    return missing
  }

  test('names what the host does not have, and not what it could not look up', async () => {
    const hasSecret = async (name: string) => {
      if (name === 'UNREACHABLE') throw new Error('away')
      return name === 'IN_VAULT'
    }
    const names = ['IN_VAULT', 'UNREACHABLE', 'NOWHERE']
    assert.deepStrictEqual(await missingFrom(hasSecret, names), ['NOWHERE'])
    assert.deepStrictEqual(await missingFrom(undefined, names), names)
  })

  test('a lookup that never answers keeps no other warning back', async () => {
    const hasSecret = (name: string) =>
      name === 'PENDING'
        ? new Promise<boolean>(() => {})
        : Promise.resolve(false)
    assert.deepStrictEqual(
      await missingFrom(hasSecret, ['PENDING', 'MISSING']),
      ['MISSING']
    )
  })

  test('a lookup that throws before it is a promise is one that failed', async () => {
    const hasSecret = () => {
      throw new Error('not ready')
    }
    assert.deepStrictEqual(await missingFrom(hasSecret, ['KEY']), [])
  })
})

describe('PIKKU_ENV_FILE=0', () => {
  test('a secret Pikku would make is missing when the host did not give it', () => {
    const definitions = [{ secretId: 'GEN', generate: { size: 16 } }]
    assert.deepEqual(
      missingRequiredSecrets(definitions, { PIKKU_ENV_FILE: '0' }, []),
      ['GEN']
    )
  })

  test('a .env file is neither read nor counted on', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pikku-no-env-'))
    writeFileSync(join(dir, '.env'), 'FROM_FILE=1\n')
    const before = process.env.PIKKU_ENV_FILE
    try {
      delete process.env.PIKKU_ENV_FILE
      assert.deepStrictEqual(readEnvFile(join(dir, '.env')), { FROM_FILE: '1' })
      process.env.PIKKU_ENV_FILE = '0'
      assert.equal(usesEnvFiles(), false)
      assert.deepStrictEqual(readEnvFile(join(dir, '.env')), {})
      assert.equal(frontendEnv({}, {}, dir).FROM_FILE, undefined)
    } finally {
      if (before === undefined) delete process.env.PIKKU_ENV_FILE
      else process.env.PIKKU_ENV_FILE = before
    }
  })

  test('no file is made when every secret has a value already', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pikku-no-env-'))
    const secret = { name: 'KEY', generate: () => 'made' }
    assert.deepStrictEqual(
      ensureDevSecrets(join(dir, '.env'), [secret], { KEY: 'given' }),
      []
    )
    assert.equal(existsSync(join(dir, '.env')), false)
  })
})
