import { wireHTTP } from '#pikku/http'
import { sendWelcome } from './welcome.functions.js'

wireHTTP({
  method: 'post',
  route: '/welcome',
  func: sendWelcome,
  auth: false,
})
