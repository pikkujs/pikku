import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { runProjectLayoutChecks } from './project-layout-checks.js'
import { runProjectShapeChecks } from './project-shape-checks.js'
import { runScaffoldDuplicateChecks } from './scaffold-duplicate-checks.js'
import { runTypeIdentityChecks } from './type-identity-checks.js'
import { validationProfile } from './validation-profile.js'
import type { ValidateFinding } from './virtual-user-checks.js'
import { runWorkspaceExportsChecks } from './workspace-exports-checks.js'

/**
 * The checks that need the whole workspace in view: two packages disagreeing
 * about a shared dependency or about what one of them exports.
 */
export const runWorkspaceChecks = async (
  root: string
): Promise<ValidateFinding[]> => {
  const findings: ValidateFinding[] = []
  if (existsSync(join(root, 'node_modules'))) {
    // oxlint-disable-next-line node/no-process-env -- the same way out the warning before codegen offers
    if (!process.env?.PIKKU_SKIP_TYPE_IDENTITY_CHECK) {
      findings.push(...(await runTypeIdentityChecks(root)))
    }
  }
  findings.push(...(await runWorkspaceExportsChecks(root)))
  return findings
}

/**
 * Whether the project is put together so that what gets generated can be used:
 * what is missing, where it sits, and what two packages disagree about.
 * `projectDir` holds the pikku.config.json; `root` is the workspace around it,
 * or the project itself. A project inside a larger workspace is not failed
 * over what its neighbours import.
 */
export const runStructureChecks = async (
  projectDir: string,
  root: string
): Promise<ValidateFinding[]> => {
  const findings: ValidateFinding[] = []
  const profile = validationProfile(projectDir)
  if (profile) {
    findings.push(
      ...(await runProjectShapeChecks(projectDir, profile === 'platform')),
      ...(await runProjectLayoutChecks(projectDir)),
      ...(await runScaffoldDuplicateChecks(projectDir))
    )
  }
  if (root === projectDir) findings.push(...(await runWorkspaceChecks(root)))
  return findings
}
