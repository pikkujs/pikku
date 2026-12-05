import { convert } from 'html-to-text'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as confirmEmail from './confirm-email.js'
import { locales } from './paraglide/runtime.js'
import * as resetPassword from './reset-password.js'
import type {
  EmailLocale,
  EmailName,
  EmailTemplateRef,
  EmailTemplates,
  RenderedEmail,
} from './types.js'

export type * from './types.js'

type Entry<N extends EmailName> = {
  body: (data: EmailTemplates[N], locale: EmailLocale) => ReactElement
  subject: (locale: EmailLocale) => string
}

const templates: { [N in EmailName]: Entry<N> } = {
  'confirm-email': {
    body: (data, locale) =>
      createElement(confirmEmail.ConfirmEmail, { ...data, locale }),
    subject: confirmEmail.subject,
  },
  'reset-password': {
    body: (data, locale) =>
      createElement(resetPassword.ResetPassword, { ...data, locale }),
    subject: resetPassword.subject,
  },
}

const DOCTYPE =
  '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">'

const toText = (html: string): string =>
  convert(html, {
    wordwrap: false,
    selectors: [
      ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
        selector,
        options: { uppercase: false },
      })),
      { selector: 'img', format: 'skip' },
      { selector: '[data-skip-in-text=true]', format: 'skip' },
      { selector: 'a', options: { linkBrackets: false } },
    ],
  })

export const renderEmail = <N extends EmailName>({
  name,
  locale = 'en',
  data,
}: EmailTemplateRef<N>): RenderedEmail => {
  if (!Object.hasOwn(templates, name)) {
    throw new Error(`Unknown email template: ${name}`)
  }
  if (!(locales satisfies readonly EmailLocale[]).includes(locale)) {
    throw new Error(`Unknown email locale: ${locale}`)
  }
  const { body, subject }: Entry<N> = templates[name]
  const html = DOCTYPE + renderToStaticMarkup(body(data, locale))
  return { subject: subject(locale), html, text: toText(html) }
}
