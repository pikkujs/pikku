import { wireMessaging } from '@pikku/core/messaging'
import { chatHandler } from './functions.js'
import { pikkuSessionlessFunc } from './pikku.js'

wireMessaging({
  name: 'whatsapp',
  type: 'webhook',
  route: '/messaging/whatsapp',
  platform: 'whatsapp',
  func: chatHandler,
  auth: false,
  tags: ['chat'],
})

wireMessaging({
  name: 'chat-ws',
  type: 'websocket',
  func: pikkuSessionlessFunc<{ text: string }, void>(async () => {}),
  description: 'Live chat',
})

wireMessaging({
  name: 'listener',
  type: 'listener',
  func: chatHandler,
  auth: 'yes',
})
wireMessaging({
  name: 'off',
  type: 'webhook',
  route: '/off',
  func: chatHandler,
  disabled: true,
})
wireMessaging({ name: 'nofunc', type: 'webhook' })
wireMessaging({ name: 'notype', func: chatHandler })
