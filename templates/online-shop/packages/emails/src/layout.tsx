import type { ReactNode } from 'react'
import { Body, Container, Head, Html, Preview, Text } from '@pikku/react-email'
import { appName } from './brand.js'
import { m } from './paraglide/messages.js'
import type { EmailLocale } from './types.js'

type Props = { locale: EmailLocale; preview: string; children: ReactNode }

export const Layout = ({ locale, preview, children }: Props) => (
  <Html lang={locale}>
    <Head />
    <Body className="m-0 bg-background font-sans text-foreground">
      <Preview>{preview}</Preview>
      <Container className="mx-auto max-w-[560px] px-4 py-8">
        <Text className="m-0 mb-3 text-xs font-bold tracking-widest text-primary uppercase">
          {appName}
        </Text>
        {children}
        <Text className="m-0 mt-8 text-[13px] leading-6 text-muted-foreground">
          {m.common_footer({}, { locale })}
        </Text>
      </Container>
    </Body>
  </Html>
)
