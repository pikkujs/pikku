import { wireHTTP } from '#pikku/http'
import { wireChannel } from '#pikku/channel'
import {
  auditedReadsSingletonsOnly,
  auditedThroughConstant,
  auditedThroughSpread,
  channelAudited,
  channelPlain,
  readsSingletonsOnly,
  readsWireService,
} from './wire-services.functions.js'

wireHTTP({
  auth: false,
  method: 'get',
  route: '/wire-services/singletons-only',
  func: readsSingletonsOnly,
})

wireHTTP({
  auth: false,
  method: 'get',
  route: '/wire-services/wire',
  func: readsWireService,
})

wireHTTP({
  auth: false,
  method: 'get',
  route: '/wire-services/audited',
  func: auditedReadsSingletonsOnly,
})

wireHTTP({
  auth: false,
  method: 'get',
  route: '/wire-services/audited-constant',
  func: auditedThroughConstant,
})

wireHTTP({
  auth: false,
  method: 'get',
  route: '/wire-services/audited-spread',
  func: auditedThroughSpread,
})

wireChannel({
  name: 'wire-services',
  route: '/wire-services/channel',
  auth: false,
  onMessageWiring: {
    action: {
      plain: channelPlain,
      audited: channelAudited,
    },
  },
})
