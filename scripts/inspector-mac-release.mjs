import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const environment = 'publish-without-macos-rust'
const jobName = 'Rust build (pikku-inspect-rs, darwin-arm64)'

// Include the build recipe, toolchain, locked sources and embedded JS. A
// Changesets version bump to package.json alone leaves the binary unchanged.
function macArtifactName() {
  const inputs = execFileSync('git', [
    'ls-tree',
    '-r',
    '-z',
    'HEAD',
    '--',
    'packages/inspector-rust/src',
    'packages/inspector-rust/build.rs',
    'packages/inspector-rust/Cargo.toml',
    'packages/inspector-rust/Cargo.lock',
    'packages/inspector-rust/.cargo',
    'packages/inspector-go/internal/schemas/zodjs',
    '.cargo',
    'rust-toolchain.toml',
    '.github/actions/setup-rust',
    '.github/actions/inspector-rs-build',
    '.github/workflows/publish.yml',
    'scripts/inspector-mac-release.mjs',
  ])
  return (
    'pikku-inspect-rs-darwin-arm64-' +
    createHash('sha256').update(inputs).digest('hex')
  )
}

export function previousBuild(api, name, repo, currentRun) {
  const { artifacts } = api(`actions/artifacts?name=${name}&per_page=30`)
  for (const artifact of artifacts) {
    const source = artifact.workflow_run
    if (
      artifact.name !== name ||
      artifact.expired ||
      !/^sha256:[a-f0-9]{64}$/.test(artifact.digest) ||
      !(Date.parse(artifact.expires_at) > Date.now() + 86400000) ||
      !source?.id ||
      String(source.id) === currentRun ||
      source.head_repository_id !== source.repository_id
    ) {
      continue
    }
    // PRs and Full Suite builds can upload identically named artifacts.
    // Only Publish on main builds without restoring a shared Cargo cache.
    const run = api(`actions/runs/${source.id}`)
    if (
      run.path === '.github/workflows/publish.yml' &&
      run.event === 'workflow_run' &&
      run.conclusion === 'success' &&
      run.head_branch === 'main' &&
      run.head_repository?.full_name === repo
    ) {
      return artifact
    }
  }
}

export function checkOutage(api, run, attempt) {
  const { jobs } = api(
    `actions/runs/${run}/attempts/${attempt}/jobs?per_page=100`
  )
  const matches = jobs.filter((job) => job.name === jobName)
  const [job] = matches
  if (
    matches.length !== 1 ||
    job.conclusion !== 'cancelled' ||
    job.runner_name ||
    job.steps?.length !== 0 ||
    !api(`check-runs/${job.id}/annotations`).some((a) =>
      a.message.includes(
        'The job was not acquired by Runner of type hosted even after multiple attempts'
      )
    )
  ) {
    throw new Error(
      'No confirmed macOS runner shortage. A failed build cannot be waived.'
    )
  }
  // Referencing a nonexistent environment in a job would create an
  // unprotected one. Check it before scheduling the deployment.
  let config
  try {
    config = api(`environments/${environment}`)
  } catch {
    throw new Error(
      `Cannot verify ${environment}. Configure the environment and required reviewers before retrying.`
    )
  }
  if (
    !config.protection_rules?.some(
      (rule) => rule.type === 'required_reviewers' && rule.reviewers?.length
    )
  ) {
    throw new Error(
      `Configure required reviewers for ${environment} before retrying.`
    )
  }
}

export function checkApproval(api, run) {
  const reviews = api(`actions/runs/${run}/approvals`)
  if (
    !reviews.some(
      (review) =>
        review.state === 'approved' &&
        review.user?.type === 'User' &&
        review.environments.some((env) => env.name === environment)
    )
  ) {
    throw new Error('Missing human approval for this release.')
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const {
    GITHUB_REPOSITORY: repo,
    GITHUB_RUN_ID: run,
    GITHUB_RUN_ATTEMPT: attempt,
    GITHUB_OUTPUT: output,
    // eslint-disable-next-line node/no-process-env -- GitHub Actions entry point
  } = process.env
  const api = (path) =>
    JSON.parse(
      execFileSync('gh', ['api', `repos/${repo}/${path}`], { encoding: 'utf8' })
    )
  switch (process.argv[2]) {
    case 'reuse': {
      const name = macArtifactName()
      appendFileSync(output, `name=${name}\n`)
      let artifact
      try {
        artifact = previousBuild(api, name, repo, run)
      } catch {
        console.warn(
          '::warning::Could not look up a previous Publish artifact. Building on macOS.'
        )
      }
      if (artifact) {
        console.log(
          `Reusing artifact ${artifact.id} from Publish run ${artifact.workflow_run.id}`
        )
        appendFileSync(
          output,
          `run=${artifact.workflow_run.id}\nartifact=${artifact.id}\n`
        )
      }
      break
    }
    case 'outage':
      checkOutage(api, run, attempt)
      break
    case 'approval':
      checkApproval(api, run)
      break
    default:
      throw new Error('Expected reuse, outage or approval')
  }
}
