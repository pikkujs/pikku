import {
  wireTrigger,
  wireTriggerSource,
  wireTriggerWebhookSource,
} from '@pikku/core/trigger'

declare const receive: any
declare const onEvent: any
declare const poll: any

wireTriggerWebhookSource({
  name: 'bank',
  events: { 'payment.received': {} },
  receive,
  verify: async () => true,
})
wireTrigger({
  name: 'bank:payment.received',
  title: 'Payment received',
  description: 'A payment arrived in the account.',
  func: onEvent,
})

wireTriggerSource({ name: 'ticker', func: poll })
wireTrigger({
  name: 'ticker',
  description: 'Fires every tick.',
  func: onEvent,
})

wireTriggerSource({ name: 'inline-ticker', func: async () => {} })
wireTriggerSource({ name: 'idle', func: poll })
wireTriggerWebhookSource({ name: 'quiet', receive })

// A title alone does not word a trigger: PKU376 asks for the description.
wireTrigger({ name: 'ghost:event', title: 'Ghost', func: onEvent })
wireTrigger({ name: 'paused', func: onEvent, disabled: true })
wireTriggerSource({ name: 'paused', func: poll })

// A source name that holds a colon fires `acme:eu:ping`, not a trigger of `acme`.
wireTriggerWebhookSource({ name: 'acme:eu', events: { ping: {} }, receive })
wireTrigger({ name: 'acme:eu:ping', func: onEvent })
