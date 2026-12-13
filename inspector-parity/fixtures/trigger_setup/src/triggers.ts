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
wireTrigger({ name: 'bank:payment.received', func: onEvent })

wireTriggerSource({ name: 'ticker', func: poll })
wireTrigger({ name: 'ticker', func: onEvent })

wireTriggerSource({ name: 'inline-ticker', func: async () => {} })
wireTriggerSource({ name: 'idle', func: poll })
wireTriggerWebhookSource({ name: 'quiet', receive })

wireTrigger({ name: 'ghost:event', func: onEvent })
wireTrigger({ name: 'paused', func: onEvent, disabled: true })
wireTriggerSource({ name: 'paused', func: poll })

// A source name that holds a colon fires `acme:eu:ping`, not a trigger of `acme`.
wireTriggerWebhookSource({ name: 'acme:eu', events: { ping: {} }, receive })
wireTrigger({ name: 'acme:eu:ping', func: onEvent })
