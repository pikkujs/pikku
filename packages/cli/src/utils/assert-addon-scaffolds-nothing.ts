import { PikkuCLIConfigError } from './pikku-cli-config-error.js'

/** The `scaffold` keys that only say where `pikku new` writes. */
const FOLDERS = new Set([
  'addonDir',
  'functionDir',
  'wiringDir',
  'middlewareDir',
  'permissionDir',
  'pikkuDir',
])

/**
 * A scaffold generates wiring, and an addon may not wire: the app that installs
 * it does. So an addon turns no scaffold feature on.
 */
export const assertAddonScaffoldsNothing = (
  config: { addon?: unknown; scaffold?: unknown },
  file: string
): void => {
  if (!config.addon || !config.scaffold) return
  const enabled = Object.entries(config.scaffold)
    .filter(([key, value]) => !FOLDERS.has(key) && value)
    .map(([key]) => `scaffold.${key}`)
  if (enabled.length > 0) {
    throw new PikkuCLIConfigError(
      `${file} is an addon and turns on ${enabled.join(', ')}. A scaffold belongs in the app, not in an addon: it generates wiring, and an addon may not wire. Set it in the config of the app that installs this addon.`
    )
  }
}
