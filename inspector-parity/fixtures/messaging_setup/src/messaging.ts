import { wireMessaging } from '@pikku/core/messaging'

declare const adapter: any
declare const handler: any

wireMessaging({ name: 'slack-in', type: 'webhook', route: '/slack', platform: 'slack', adapter, func: handler })

wireMessaging({ name: 'alerts', adapter })
