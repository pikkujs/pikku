import { wireRemoteAddon } from '#pikku/addon'

// A remote addon, wired the way Studio wires its cloud addon: a versioned contract
// whose SDK sits in remote-sdk/ (copied into .pikku/remote by the test script, so
// `pikku all` finds it pinned by pikku-addons.lock and never asks a registry), and
// whose calls are forwarded to the host the test starts at MACHINES_HOST_URL.
// `restartMachine` is in the contract but this wiring does not expose it.
wireRemoteAddon({
  name: 'machines',
  package: '@pikku/verifier-mock-remote-contract@^1.0.0',
  serverUrl: async ({ variables }) =>
    (await variables.get('MACHINES_HOST_URL')) ?? '',
  expose: ['listMachines', 'machineStatus'],
})
