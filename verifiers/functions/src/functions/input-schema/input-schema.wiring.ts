import { wireHTTP } from '#pikku/http'
import { book, count } from './input-schema.functions.js'

wireHTTP({
  auth: false,
  method: 'post',
  route: '/input-schema/book',
  func: book,
})

wireHTTP({
  auth: false,
  method: 'get',
  route: '/input-schema/count',
  func: count,
})
