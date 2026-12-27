import type { StaticMount } from '../../server/dev-server-runner.interface.js'
import {
  assertFrontendBuilt,
  type ServedFrontend,
} from '../../utils/frontend.js'

/**
 * Turn the served frontend into the mount that serves it.
 *
 * The directory is checked rather than trusted because pikku only ever reads a
 * frontend's output: an unbuilt `dist` means the project's own build has not run,
 * and saying so here is far cheaper than a server that boots fine and answers
 * every page with a 404.
 */
export async function resolveFrontendMount(
  frontend: ServedFrontend
): Promise<StaticMount> {
  if (frontend.ssr) {
    throw new Error(
      `Frontend '${frontend.name}' is server-rendered (kind: "ssr"), which this server cannot render — \`pikku deploy\` with the standalone provider embeds it. Run its own server here, or drop "serve".`
    )
  }
  await assertFrontendBuilt(frontend.dir)

  return {
    urlPrefix: frontend.urlPrefix,
    directory: frontend.dir,
    spaFallback: frontend.spaFallback,
  }
}
