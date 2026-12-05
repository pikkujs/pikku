import { convert } from 'html-to-text'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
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
  const text = convert(html, {
    wordwrap: false,
    selectors: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
      selector,
      options: { uppercase: false },
    })),
  })
  return { subject: `Welcome, ${data.name}`, html, text }
}
