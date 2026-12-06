import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { toText } from '@pikku/react-email'
import type { EmailTemplateRef, RenderedEmail } from './types.js'
import { Welcome } from './welcome.js'

export type * from './types.js'

export const renderEmail = ({
  name,
  data,
}: EmailTemplateRef): RenderedEmail => {
  if (name !== 'welcome') {
    throw new Error(`Unknown email template: ${name}`)
  }
  const html = renderToStaticMarkup(createElement(Welcome, data))
  const text = toText(html)
  return { subject: `Welcome, ${data.name}`, html, text }
}
