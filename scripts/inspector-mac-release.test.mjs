import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkRustBinaries } from '../packages/inspector-rust/scripts/check-platform-binary.mjs'
import {
  checkApproval,
  checkOutage,
  previousBuild,
} from './inspector-mac-release.mjs'

const environment = 'publish-without-macos-rust'

test('only reuse digest-bearing artifacts from successful main Publish runs', () => {
  const artifact = {
    name: 'expected',
    digest: 'sha256:' + 'a'.repeat(64),
    expires_at: '2099-01-01',
    workflow_run: { id: 1, repository_id: 2, head_repository_id: 2 },
  }
  const run = {
    path: '.github/workflows/publish.yml',
    event: 'workflow_run',
    conclusion: 'success',
    head_branch: 'main',
    head_repository: { full_name: 'owner/repo' },
  }
  const lookup = (candidate, source = run) =>
    previousBuild(
      (path) =>
        path === 'actions/runs/1' ? source : { artifacts: [candidate] },
      'expected',
      'owner/repo',
      '3'
    )
  assert.equal(lookup(artifact), artifact)
  for (const change of [
    { name: 'different' },
    { expired: true },
    { digest: undefined },
    { expires_at: '2000-01-01' },
    { workflow_run: { ...artifact.workflow_run, head_repository_id: 4 } },
    { workflow_run: { ...artifact.workflow_run, id: 3 } },
  ])
    assert.equal(lookup({ ...artifact, ...change }), undefined)
  for (const change of [
    { path: '.github/workflows/full.yml' },
    { event: 'pull_request' },
    { conclusion: 'failure' },
    { head_branch: 'feature' },
    { head_repository: { full_name: 'fork/repo' } },
  ])
    assert.equal(lookup(artifact, { ...run, ...change }), undefined)
})

test('only an unassigned hosted runner on the current attempt can request review', () => {
  const job = {
    id: 42,
    name: 'Rust build (pikku-inspect-rs, darwin-arm64)',
    conclusion: 'cancelled',
    runner_name: '',
    steps: [],
  }
  const responses = {
    'actions/runs/12/attempts/2/jobs?per_page=100': { jobs: [job] },
    'check-runs/42/annotations': [
      {
        message:
          'The job was not acquired by Runner of type hosted even after multiple attempts',
      },
    ],
    [`environments/${environment}`]: {
      protection_rules: [{ type: 'required_reviewers', reviewers: [{}] }],
    },
  }
  const verify = () => checkOutage((path) => responses[path], 12, 2)
  verify()
  for (const change of [
    { conclusion: 'failure' },
    { steps: [{}] },
    { runner_name: 'mac-1' },
    { name: 'Some other job' },
  ]) {
    responses['actions/runs/12/attempts/2/jobs?per_page=100'].jobs = [
      { ...job, ...change },
    ]
    assert.throws(verify, /No confirmed/)
  }
  responses['actions/runs/12/attempts/2/jobs?per_page=100'].jobs = [job]
  responses[`environments/${environment}`] = { protection_rules: [] }
  assert.throws(verify, /required reviewers/)
  responses['check-runs/42/annotations'] = [{ message: 'Manually cancelled' }]
  assert.throws(verify, /No confirmed/)
})

test('require a human approval for the dedicated environment on this run', () => {
  const approval = {
    state: 'approved',
    user: { type: 'User' },
    environments: [{ name: environment }],
  }
  const verify = (reviews) =>
    checkApproval((path) => {
      assert.equal(path, 'actions/runs/123/approvals')
      return reviews
    }, 123)
  verify([approval])
  for (const reviews of [
    [],
    [{ ...approval, state: 'rejected' }],
    [{ ...approval, user: { type: 'Bot' } }],
    [{ ...approval, environments: [{ name: 'production' }] }],
  ])
    assert.throws(() => verify(reviews), /Missing human approval/)
})

test('the prepublish exception covers only an absent darwin-arm64 Rust target', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pikku-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const approved = { PIKKU_APPROVED_MACOS_RUST_SKIP: 'true' }
  const write = (target, bytes) => {
    const path = join(dir, 'prebuilt', target)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'pikku-inspect-rs'), bytes, { mode: 0o755 })
  }
  const elf = Buffer.alloc(1024 * 1024)
  elf.writeUInt32BE(0x7f454c46)
  elf[4] = 2
  elf.writeUInt16LE(62, 18)
  write('linux-x64', elf)
  assert.match(checkRustBinaries(dir, approved).join(), /linux-arm64/)
  elf.writeUInt16LE(183, 18)
  write('linux-arm64', elf)
  assert.match(checkRustBinaries(dir, {}).join(), /darwin-arm64/)
  assert.deepEqual(checkRustBinaries(dir, approved), [])
  write('darwin-arm64', 'corrupt')
  assert.match(checkRustBinaries(dir, approved).join(), /darwin-arm64/)
})
