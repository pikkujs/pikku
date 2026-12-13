import { wireGateway } from '@pikku/core/gateway'

declare const adapter: any
declare const handler: any

wireGateway({ name: 'slack-in', type: 'webhook', route: '/slack', platform: 'slack', adapter, func: handler })
