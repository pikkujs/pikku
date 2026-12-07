import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { toText } from '@pikku/react-email'
import type {
  EmailName,
  EmailTemplateRef,
  EmailTemplates,
  RenderedEmail,
} from './types.js'
import { Welcome } from './welcome.js'

export { samples } from './samples.js'
export type * from './types.js'

type Entry<N extends EmailName> = {
  body: (data: EmailTemplates[N]) => ReactElement
  subject: (data: EmailTemplates[N]) => string
}

const templates: { [N in EmailName]: Entry<N> } = {
  welcome: {
    body: (data) => createElement(Welcome, data),
    subject: (data) => `Welcome, ${data.name}`,
  },
}

export const renderEmail = <N extends EmailName>({
  name,
  data,
}: EmailTemplateRef<N>): RenderedEmail => {
  if (!Object.hasOwn(templates, name)) {
    throw new Error(`Unknown email template: ${name}`)
  }
  const { body, subject }: Entry<N> = templates[name]
  const html = renderToStaticMarkup(body(data))
  return { subject: subject(data), html, text: toText(html) }
}
