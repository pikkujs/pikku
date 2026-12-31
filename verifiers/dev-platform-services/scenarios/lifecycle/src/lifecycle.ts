import { pikkuServerLifecycle } from '#pikku/setup'
import { LocalVariablesService } from '@pikku/core/services'
import { log } from './hook-log.js'
import { chat } from './mail.messaging.js'

// `hostTag` reaches the app only when the platform services were loaded before
// createSingletonServices.
export const lifecycle = pikkuServerLifecycle({
  beforeStart: (services) =>
    log(
      `app:beforeStart hostTag=${(services as any).hostTag?.tag ?? 'missing'}`
    ),
  afterStart: async ({ messaging }) => {
    await log('app:afterStart')
    if (!new LocalVariablesService().get<string>('PIKKU_APP_SENDS')) return
    const direct = await chat.send({ to: 'C1', text: 'direct' })
    const routed = await chat.deliver(
      'C2',
      { text: 'routed' },
      {
        scope: 'app',
        deliveryId: 'd1',
        connectionId: 'c1',
        credentialId: 'default',
      }
    )
    const email = await messaging!.email!.send({
      to: 'a@example.com',
      subject: 'Hi',
      text: 'email',
    })
    await log(
      `app told ${direct.reference} ${routed.reference} ${email.messageId}`
    )
  },
  beforeStop: () => log('app:beforeStop'),
  afterStop: () => log('app:afterStop'),
})
