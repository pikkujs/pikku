import type { EmailTemplateRef, RenderedEmail } from './dist/index.js'

export declare const renderEmail: (
  ref: EmailTemplateRef
) => Promise<RenderedEmail>
