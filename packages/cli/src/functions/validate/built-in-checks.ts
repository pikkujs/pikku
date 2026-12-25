import {
  pikkuCheck,
  type CheckReport,
  type PikkuCheck,
} from '@pikku/core/check'
import {
  isAddonPackage,
  runAddonPackageChecks,
} from './addon-package-checks.js'
import { declaredBlockPackages, runBlockChecks } from './block-checks.js'
import { runCollectionRoleChecks } from './collection-role-checks.js'
import { hasInlangProject, runI18nChecks } from './i18n-checks.js'
import { runMocksChecks, usesMocks } from './mocks-checks.js'
import {
  hasPlaceholderSurface,
  runPlaceholderBrandChecks,
} from './placeholder-brand-checks.js'
import { hasAppStyles, runStylingChecks } from './styling-checks.js'
import { discoverTargets, type ValidateTarget } from './validate-targets.js'
import { validationProfile } from './validation-profile.js'
import type { ValidateFinding } from './virtual-user-checks.js'

type BuiltInCheck = {
  check: PikkuCheck
  /** Where it may run: a project, any package, or the whole repository. */
  scope: (target: ValidateTarget) => Promise<boolean>
}

const project: BuiltInCheck['scope'] = async ({ dir }) =>
  validationProfile(dir) !== undefined
const anyPackage: BuiltInCheck['scope'] = async () => true
const repository: BuiltInCheck['scope'] = async ({ label }) => label === '.'

const pass = (report: CheckReport, findings: ValidateFinding[]): void => {
  for (const { id, severity, message, fixHint, path } of findings) {
    const level = severity === 'critical' ? 'error' : severity
    report[level](id, { message, fix: fixHint, path })
  }
}

/** Pikku's own checks, by the id they are reported under. */
export const BUILT_IN_CHECKS: Record<string, BuiltInCheck> = {
  'collection-system-role': {
    scope: anyPackage,
    check: pikkuCheck({
      title: 'Every collection grant names a role that exists',
      applies: ({ files }) => files.exists('db/collections.ts'),
      func: async ({ files }, _data, { report }) =>
        pass(report, await runCollectionRoleChecks(files.root)),
    }),
  },
  // Only where there is a .mocks/ directory or a stub hook call.
  mocks: {
    scope: project,
    check: pikkuCheck({
      title: 'Mocks and stub hooks match the project',
      applies: ({ files }) => usesMocks(files.root),
      func: async ({ files }, _data, { report }) =>
        pass(report, await runMocksChecks(files.root)),
    }),
  },
  'placeholder-brand': {
    scope: project,
    check: pikkuCheck({
      title: 'The brand has no template names left in it',
      applies: ({ files }) => hasPlaceholderSurface(files.root),
      func: async ({ files }, _data, { report }) =>
        pass(report, await runPlaceholderBrandChecks(files.root)),
    }),
  },
  'app-custom-css': {
    scope: project,
    check: pikkuCheck({
      title: 'The app is styled with Tailwind classes, not its own stylesheets',
      applies: ({ files }, { release }) =>
        (!!release?.to || validationProfile(files.root) !== 'platform') &&
        hasAppStyles(files.root),
      func: async ({ files }, _data, { report }) =>
        pass(report, await runStylingChecks(files.root)),
    }),
  },
  // Only the locales the project lists as live are held to full translation.
  i18n: {
    scope: anyPackage,
    check: pikkuCheck({
      title: 'Every live language is translated',
      applies: ({ files }) => hasInlangProject(files.root),
      func: async ({ files }, _data, { report }) =>
        pass(report, await runI18nChecks(files.root)),
    }),
  },
  blocks: {
    scope: repository,
    check: pikkuCheck({
      title: 'The declared block packages are complete',
      applies: ({ files }) => declaredBlockPackages(files.root) !== undefined,
      func: async ({ files }, _data, { report }) =>
        pass(
          report,
          await runBlockChecks(files.root, await discoverTargets(files.root))
        ),
    }),
  },
  'addon-package': {
    scope: anyPackage,
    check: pikkuCheck({
      title: 'The add-on publishes everything it needs',
      applies: ({ files }) => isAddonPackage(files.root),
      func: async ({ files }, _data, { report }) =>
        pass(report, await runAddonPackageChecks(files.root)),
    }),
  },
}
