import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { serializeMessagingScaffold } from '../../../../src/functions/wirings/messaging/scaffold.js'

const generated = serializeMessagingScaffold(
  (name) => `./${name}/index.js`,
  false
)

const typesOf = (name: string) => {
  const found = generated.match(
    new RegExp(`export const ${name}=pikkuFunc<([^,]+),([^>]+)>`)
  )
  assert.ok(found, `expected ${name} to be generated`)
  return { input: found[1]!, output: found[2]! }
}

/**
 * Core types these values `unknown`, which `pikku all --fail-on-error` refuses
 * in a contract (PKU466): an app with messaging could not pass its own CI.
 */
describe('serializeMessagingScaffold: contracts say what the values are', () => {
  test('the data of a message to send is JSON', () => {
    assert.equal(typesOf('sendMessage').input, 'MessageToSend')
    assert.match(
      generated,
      /export interface MessageToSend extends Omit<MessageRequest,'data'> \{data:JSONValue\}/
    )
  })

  test('the target of a destination is JSON, read and written', () => {
    assert.equal(
      typesOf('getMessagingConfiguration').output,
      'MessagingSettings'
    )
    assert.equal(typesOf('configureMessaging').input, 'MessagingUpdate')
    for (const name of ['MessagingSettings', 'MessagingUpdate'])
      assert.match(
        generated,
        new RegExp(`export interface ${name} \\{configuration:RoutingSettings;`)
      )
    assert.match(
      generated,
      /export interface DestinationSettings extends Omit<[^{]+,'target'> \{target:JSONValue\}/
    )
  })
})
