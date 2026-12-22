const [, , version, core] = process.argv
if (!version) throw new Error('Missing published CLI version')

const overrides = {}
// CLI 0.12.231 reads gateways.meta. Inspector 0.12.134 renamed it to messaging.
// Keep this exception in the temporary install for that release only.
if (version === '0.12.231') {
  overrides['@pikku/inspector'] = '0.12.133'
  overrides['@pikku/inspector-rs'] = '0.12.7'
}
if (core) overrides['@pikku/core'] = core

console.log(
  JSON.stringify({
    name: 'pikku-bootstrap',
    private: true,
    dependencies: { '@pikku/cli': version },
    overrides,
  })
)
