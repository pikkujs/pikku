import { wireHTTP } from '#pikku/http'
import { book } from './input-schema.functions.js'

wireHTTP({
  auth: false,
  method: 'post',
  route: '/input-schema/book',
  func: book,
})
