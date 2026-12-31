//~ name: transactional-email
//~ title: Transactional email (render, then send)
//~ when: The app sends an email — welcome, confirmation, digest, notification. Pass the EMAIL as the entity (`--entity order-confirmation`) and it writes the function that sends it, named for it. The body starts as plain text, which needs nothing else. Anything that returns `{ subject, html, text }` replaces it with one spread: an email published in Appi, or a renderer of your own (pikku-emails skill). Every link must be an ABSOLUTE url — emails cannot use relative links.
//~ entity: welcomeEmail

// ===== FILE: packages/functions/src/functions/send-welcome-email.function.ts =====
import { z } from 'zod'
import { pikkuSessionlessFunc } from '#pikku/function'

//~ input/output are named module-level consts — never inline at the input:/output:
//~ site (PKU489). `messaging` is always wired; there is nothing to register.
export const SendWelcomeEmailInput = z.object({
  email: z.string().email(),
  firstName: z.string(),
})
export const SendWelcomeEmailOutput = z.object({ ok: z.boolean() })

export const sendWelcomeEmail = pikkuSessionlessFunc({
  expose: true,
  description: 'Send the welcome-email email.',
  input: SendWelcomeEmailInput,
  output: SendWelcomeEmailOutput,
  func: async ({ messaging }, input) => {
    await messaging.email.send({
      to: input.email,
      //~ With a renderer, these two lines become `...welcome.render({ firstName: input.firstName }),`
      subject: 'A message for you',
      text: `Hello ${input.firstName},\n\nSay what happened and what to do next.`,
    })
    return { ok: true }
  },
})

//~ Many recipients? Promise.all the sends inside ONE function body — see
//~ {name: workflow} for the digest fan-out pattern.
