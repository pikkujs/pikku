import { Button, Heading, Text } from '@pikku/react-email'
import { Layout } from './layout.js'
import type { EmailLocale } from './types.js'

type Props = {
  locale: EmailLocale
  preview: string
  heading: string
  intro: string
  action: string
  url: string
  fallback: string
  expiry: string
}

/** An email asking the recipient to follow one link. */
export const ActionEmail = (props: Props) => (
  <Layout locale={props.locale} preview={props.preview}>
    <Heading className="m-0 mb-4 text-[28px] leading-8 text-foreground">
      {props.heading}
    </Heading>
    <Text className="m-0 mb-6 text-base leading-7 text-muted-foreground">
      {props.intro}
    </Text>
    <Button
      href={props.url}
      className="rounded-lg bg-primary px-6 py-3 font-bold text-primary-foreground"
    >
      {props.action}
    </Button>
    <Text className="m-0 mt-6 mb-2 text-sm leading-6 text-foreground">
      {props.fallback}
    </Text>
    <Text className="m-0 text-sm leading-6 break-all text-muted-foreground">
      {props.url}
    </Text>
    <Text className="m-0 mt-6 text-[13px] leading-6 text-muted-foreground">
      {props.expiry}
    </Text>
  </Layout>
)
