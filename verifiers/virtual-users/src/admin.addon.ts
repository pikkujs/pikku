import { wireAddon } from '#pikku/addon'

/**
 * The admin addon, for its virtual-user actions: the namespaced front door a
 * screen calls, beside the scaffold's own `runVirtualUser`.
 */
wireAddon({
  name: 'admin',
  package: '@pikku/addon-admin',
  expose: ['runVirtualUser', 'setVirtualUserSchedule'],
  globalSecrets:
    'administering secrets and variables means reading, writing and checking any name an operator supplies at runtime, so it cannot be scoped to a declared set',
  globalCredentials:
    'administering credentials means setting and clearing any of them, for any user, so it cannot be scoped to a declared set',
})
