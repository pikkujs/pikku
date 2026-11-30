import { pikkuState } from '@pikku/core/state'

/** The queue `scaffold.virtualUser` wires `executeVirtualUserRun` to. */
export const VIRTUAL_USER_RUN_QUEUE = 'pikku-virtual-user-runs'

/**
 * The virtual users the host declares, and which of its environments are
 * production, as the host's bootstrap registered them.
 *
 * Read from runtime state rather than `metaService`, because no deploy runtime
 * has the meta directory: a deployed stage starting a run would otherwise find
 * no virtual users at all.
 */
export const declaredVirtualUsers = () => {
  const meta = pikkuState(null, 'virtualUsers', 'meta')
  if (!meta) {
    throw new Error(
      'No virtual users are registered: the bootstrap did not import workflow/pikku-virtual-users-meta.gen.ts. Run `pikku all` and import the generated bootstrap.'
    )
  }
  return meta
}
