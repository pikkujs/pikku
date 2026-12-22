import { wireHTTP } from '#pikku/http'
import { editCounter } from './room.function.js'

wireHTTP({
  auth: false,
  route: '/api/counter',
  method: 'post',
  func: editCounter,
})
