import type { EmailName, EmailTemplates } from './types.js'

/** Made-up data each email is previewed with. Never a real person's. */
export const samples: { [N in EmailName]: EmailTemplates[N] } = {
  'confirm-email': {
    email: 'sam@example.com',
    confirmUrl: 'https://example.com/confirm/4f9a',
  },
  'reset-password': {
    email: 'sam@example.com',
    resetUrl: 'https://example.com/reset/4f9a',
  },
}
