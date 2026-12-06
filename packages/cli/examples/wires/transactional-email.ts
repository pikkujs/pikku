//~ name: transactional-email
//~ title: Themed transactional email (React component + send call)
//~ when: The app sends an email — welcome, confirmation, digest, notification. Pass the EMAIL as the entity (`--entity order-confirmation`) and it writes the React email in packages/emails plus the sending function, both already named for it. Registering the email is still yours (see the steps). Build the emails package and run pikku-verify afterwards, before the `name:` you pass to `emailService.send` type-checks. Style with theme classes (never a literal colour), and add a Button ONLY if you already hold a real ABSOLUTE url to point it at — emails cannot use relative links.
//~ entity: welcomeEmail
//~ steps:
//~ The project needs a `packages/emails` package; the pikku-emails skill shows how to set one up.
//~ 1. In `packages/emails/src/types.ts` add to `EmailTemplates`:
//~      'welcome-email': { firstName: string }
//~ 2. In `packages/emails/src/index.ts` register it:
//~      import * as welcomeEmail from './welcome-email.js'
//~      'welcome-email': {
//~        body: (data) => createElement(welcomeEmail.WelcomeEmail, data),
//~        subject: welcomeEmail.subject,
//~      },
//~ 3. In `packages/emails/src/samples.ts` add made-up data for it (never a real person's):
//~      'welcome-email': { firstName: 'Sam' }
//~ 4. Run pikku-verify: it builds the emails package and renders every email with its sample.

// ===== FILE: packages/emails/src/welcome-email.tsx =====
//~ Wording that has to be translated moves into `messages/<locale>.json` (pikku-emails skill).
//~ `className` must be a literal string: the build turns it into inline styles from the theme.
import { Body, Container, Head, Heading, Html, Preview, Text } from '@pikku/react-email'
import type { EmailTemplates } from './types.js'

export const subject = () => 'A message for you'

export const WelcomeEmail = ({ firstName }: EmailTemplates['welcome-email']) => (
  <Html lang="en">
    <Head />
    <Body className="m-0 bg-background font-sans text-foreground">
      <Preview>A message for you</Preview>
      <Container className="mx-auto max-w-[560px] px-4 py-8">
        <Heading className="m-0 mb-4 text-2xl text-foreground">Hello {firstName}</Heading>
        <Text className="m-0 text-base leading-7 text-muted-foreground">
          Say what happened and what to do next.
        </Text>
      </Container>
    </Body>
  </Html>
)

// ===== FILE: packages/functions/src/functions/send-welcome-email.function.ts =====
import { z } from 'zod'
import { pikkuSessionlessFunc } from '#pikku/function'

//~ input/output are named module-level consts — never inline at the input:/output:
//~ site (PKU489). `emailService` is always wired; there is nothing to register.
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
  func: async ({ emailService }, input) => {
    await emailService.send({
      to: input.email,
      //~ `name` and `data` are typed against packages/emails — a red squiggle here means
      //~ the email is not registered yet, or the emails package has not been rebuilt.
      template: {
        name: 'welcome-email',
        data: { firstName: input.firstName },
      },
    })
    return { ok: true }
  },
})

//~ Many recipients? Promise.all the sends inside ONE function body — see
//~ {name: workflow} for the digest fan-out pattern.
