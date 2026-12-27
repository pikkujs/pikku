import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  EmailAttachment,
  EmailService,
  SendEmailInput,
  SendEmailResult,
  SendHTMLEmailInput,
  SendTextEmailInput,
} from '../../src/services/email-service.js'

const receipt: EmailAttachment = {
  filename: 'receipt.pdf',
  content: new Uint8Array([1, 2, 3]),
  contentType: 'application/pdf',
}

const logo: EmailAttachment = {
  filename: 'logo.png',
  content: 'aGVsbG8=',
  contentType: 'image/png',
  contentId: 'logo',
  disposition: 'inline',
}

test('a text email carries attachments', () => {
  const input: SendTextEmailInput = {
    to: 'user@example.com',
    text: 'Your receipt is attached',
    attachments: [receipt],
  }

  assert.deepEqual(input.attachments, [receipt])
})

test('an html email carries attachments', () => {
  const input: SendHTMLEmailInput = {
    to: 'user@example.com',
    html: '<img src="cid:logo" />',
    attachments: [logo],
  }

  assert.equal(input.attachments?.[0]?.disposition, 'inline')
  assert.equal(input.attachments?.[0]?.contentId, 'logo')
})

test('attachments are optional on every variant', () => {
  const inputs: SendEmailInput[] = [
    { to: 'user@example.com', text: 'hello' },
    { to: 'user@example.com', html: '<p>hello</p>' },
  ]

  for (const input of inputs) {
    assert.equal(input.attachments, undefined)
  }
})

test('a wrapping service forwards attachments to its delegate', async () => {
  const sent: SendEmailInput[] = []
  const delegate: EmailService = {
    async send(input): Promise<SendEmailResult> {
      sent.push(input as SendEmailInput)
      return { messageId: 'delegated' }
    },
  }

  const wrapper: EmailService = {
    async send(input): Promise<SendEmailResult> {
      return delegate.send({
        ...(input as SendHTMLEmailInput),
        headers: { 'x-wrapped': 'yes' },
      })
    },
  }

  const result = await wrapper.send({
    to: 'user@example.com',
    subject: 'Receipt',
    html: '<p>Receipt</p>',
    attachments: [receipt],
  })

  assert.equal(result.messageId, 'delegated')
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0]!.attachments, [receipt])
})
