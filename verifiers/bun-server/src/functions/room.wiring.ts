import { wireHTTP } from '#pikku/http'
import { editCounter, liveCounter, endStream } from './room.function.js'

wireHTTP({
  auth: false,
  route: '/api/counter',
  method: 'post',
  func: editCounter,
})

wireHTTP({
  auth: false,
  route: '/api/counter/live',
  method: 'post',
  func: liveCounter,
})
wireHTTP({
  auth: false,
  route: '/api/counter/events',
  method: 'get',
  sse: true,
  func: endStream,
})
