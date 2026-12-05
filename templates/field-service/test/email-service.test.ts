import assert from 'node:assert'
import { describe, test } from 'node:test'
import type { EmailService, SendEmailInput } from '@pikku/core/services'
import {
  GeneratedTemplateEmailService,
  type ProjectEmailInput,
} from '../src/lib/email-service.js'

const sent: SendEmailInput[] = []
const delegate: EmailService = {
  send: async (input) => {
    sent.push(input)
    return {}
  },
}
const emailService = new GeneratedTemplateEmailService({ delegate })

type Accepted<Template> = {
  to: string
  template: Template
} extends ProjectEmailInput
  ? true
  : false

describe('GeneratedTemplateEmailService', () => {
  test('renders a template into a subject, html and text', async () => {
    await emailService.send({
      to: 'someone@example.invalid',
      template: {
        name: 'confirm-email',
        data: {
          email: 'someone@example.invalid',
          confirmUrl: 'https://example.invalid/confirm',
        },
      },
    })
    const message = sent[sent.length - 1]!
    assert.equal(message.template, undefined)
    assert.equal(message.subject, 'Confirm your email for Pikku Starter')
    assert.match(
      message.html!,
      /href="https:\/\/example\.invalid\/confirm"[^>]*style="[^"]*background-color:#3b82f6/
    )
    assert.doesNotMatch(message.html!, /class=/)
    assert.match(message.text!, /^Confirm your email$/m)
    assert.match(
      message.text!,
      /Confirm email https:\/\/example\.invalid\/confirm/
    )
  })

  test('refuses a template that does not exist', async () => {
    const wrongName: Accepted<{ name: 'nope'; data: Record<string, never> }> =
      false
    assert.equal(wrongName, false)
    await assert.rejects(
      emailService.send({
        to: 'someone@example.invalid',
        template: JSON.parse('{"name":"nope","data":{}}'),
      }),
      /Unknown email template: nope/
    )
  })
})
