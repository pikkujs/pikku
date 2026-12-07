import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  EmailService,
  SendEmailInput,
  SendEmailResult,
} from '../../src/services/email-service.js'
import {
  TemplateEmailService,
  type RenderedEmail,
  type TemplateRenderingEmailService,
  type TypedEmailService,
} from '../../src/services/template-email-service.js'

type Ref =
  | { name: 'welcome'; locale?: 'en' | 'de'; data: { name: string } }
  | { name: 'reset'; locale?: 'en' | 'de'; data: { url: string } }

const emails = {
  renderEmail: ({ name, locale, data }: Ref): RenderedEmail => ({
    subject: `${name} (${locale})`,
    html: `<p>${JSON.stringify(data)}</p>`,
    text: JSON.stringify(data),
  }),
}

const transport = () => {
  const sent: SendEmailInput[] = []
  const service: TemplateRenderingEmailService = {
    async send(input): Promise<SendEmailResult> {
      sent.push(input as SendEmailInput)
      return { messageId: 'm1' }
    },
  }
  return { sent, service }
}

test('renders a template with the emails it was given and hands the result to the transport', async () => {
  const { sent, service } = transport()
  const emailService: TypedEmailService<Ref> = new TemplateEmailService<Ref>({
    emails,
    delegate: service,
  })
  const result = await emailService.send({
    to: 'ada@example.com',
    template: { name: 'welcome', data: { name: 'Ada' } },
  })
  assert.deepEqual(result, { messageId: 'm1' })
  assert.deepEqual(sent, [
    {
      to: 'ada@example.com',
      headers: { 'x-pikku-email-template': 'welcome' },
      subject: 'welcome (en)',
      html: '<p>{"name":"Ada"}</p>',
      text: '{"name":"Ada"}',
    },
  ])
})

test('a subject on the send wins over the one the template renders', async () => {
  const { sent, service } = transport()
  const emailService = new TemplateEmailService<Ref>({
    emails,
    delegate: service,
  })
  await emailService.send({
    to: 'a@example.com',
    subject: 'Mine',
    template: { name: 'reset', data: { url: 'https://example.com' } },
  })
  assert.equal((sent[0] as { subject: string }).subject, 'Mine')
})

test('the language is the reference, else the default, else English', async () => {
  const { sent, service } = transport()
  const german = new TemplateEmailService<Ref>({
    emails,
    delegate: service,
    defaultLocale: 'de',
  })
  await german.send({
    to: 'a@example.com',
    template: { name: 'welcome', data: { name: 'A' } },
  })
  await german.send({
    to: 'a@example.com',
    template: { name: 'welcome', locale: 'en', data: { name: 'A' } },
  })
  assert.deepEqual(
    sent.map((email) => (email as { subject: string }).subject),
    ['welcome (de)', 'welcome (en)']
  )
})

test('headers the caller set are kept beside the template header', async () => {
  const { sent, service } = transport()
  await new TemplateEmailService<Ref>({ emails, delegate: service }).send({
    to: 'a@example.com',
    headers: { 'x-mine': '1' },
    template: { name: 'welcome', data: { name: 'A' } },
  })
  assert.deepEqual((sent[0] as { headers: unknown }).headers, {
    'x-mine': '1',
    'x-pikku-email-template': 'welcome',
  })
})

test('a text or HTML email goes to the transport untouched, and is not rendered', async () => {
  const { sent, service } = transport()
  let renders = 0
  const emailService = new TemplateEmailService<Ref>({
    render: (ref) => {
      renders++
      return emails.renderEmail(ref)
    },
    delegate: service,
  })
  await emailService.send({ to: 'a@example.com', text: 'hello' })
  await emailService.send({ to: 'a@example.com', html: '<b>hi</b>' })
  assert.equal(renders, 0)
  assert.deepEqual(sent, [
    { to: 'a@example.com', text: 'hello' },
    { to: 'a@example.com', html: '<b>hi</b>' },
  ])
})

test('a transport that renders itself wins over the emails, so pikku dev can show an edit', async () => {
  const { sent, service } = transport()
  service.renderTemplate = (ref) => ({
    subject: `dev ${ref.name}`,
    html: '<p>from the build on disk</p>',
    text: 'from the build on disk',
  })
  await new TemplateEmailService<Ref>({ emails, delegate: service }).send({
    to: 'a@example.com',
    template: { name: 'welcome', data: { name: 'A' } },
  })
  assert.equal((sent[0] as { subject: string }).subject, 'dev welcome')
})

test('sends through a logging transport when none is given', async () => {
  const logged: string[] = []
  const info = console.info
  console.info = (line: string) => logged.push(line)
  try {
    await new TemplateEmailService<Ref>({ emails }).send({
      to: 'a@example.com',
      template: { name: 'welcome', data: { name: 'A' } },
    })
  } finally {
    console.info = info
  }
  assert.equal(JSON.parse(logged[0]!).message, 'this email was sent')
})

test('a template that does not exist, or the wrong data, does not compile', () => {
  const emailService: TypedEmailService<Ref> = new TemplateEmailService<Ref>({
    emails,
  })
  const never = async () => {
    // prettier-ignore
    // @ts-expect-error there is no such template
    await emailService.send({ to: 'a@x.com', template: { name: 'nope', data: {} } })
    // prettier-ignore
    // @ts-expect-error the data is the wrong shape for this template
    await emailService.send({ to: 'a@x.com', template: { name: 'welcome', data: { url: 'x' } } })
    // prettier-ignore
    // @ts-expect-error an unknown language
    await emailService.send({ to: 'a@x.com', template: { name: 'welcome', locale: 'fr', data: { name: 'A' } } })
    // a plain email is still fine
    await emailService.send({ to: 'a@x.com', text: 'hi' })
  }
  assert.equal(typeof never, 'function')
})

test('stays assignable where an EmailService is expected', () => {
  const emailService = new TemplateEmailService<Ref>({ emails })
  // the service is the project's typed one; its transport is a plain EmailService
  const transportOnly: EmailService = { send: async () => ({}) }
  assert.ok(emailService)
  assert.ok(transportOnly)
})
