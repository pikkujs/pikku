import type { EmailName, EmailTemplates } from './types.js'

/** Made-up data each email is previewed with. Never a real person's. */
export const samples: { [N in EmailName]: EmailTemplates[N] } = {
  welcome: { name: 'Ada', appUrl: 'https://example.invalid/app' },
}
