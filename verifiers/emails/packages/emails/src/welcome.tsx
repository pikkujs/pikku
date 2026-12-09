import { Body, Button, Heading, Html } from '@pikku/react-email'
import type { EmailTemplates } from './types.js'

export const Welcome = ({ name, appUrl }: EmailTemplates['welcome']) => (
  <Html lang="en">
    <Body>
      <Heading>Welcome, {name}</Heading>
      <Button
        href={appUrl}
        className="rounded-lg bg-primary px-6 py-3 text-primary-foreground"
      >
        Open the app
      </Button>
    </Body>
  </Html>
)
