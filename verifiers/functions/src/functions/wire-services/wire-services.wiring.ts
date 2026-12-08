import { wireHTTP } from '#pikku/http'
import {
  auditedReadsSingletonsOnly,
  auditedThroughConstant,
  auditedWrites,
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
  route: '/wire-services/audited-writes',
  func: auditedWrites,
})
