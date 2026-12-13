import { pikkuSessionlessFunc } from '#pikku/function'
import {
  GetUserInput,
  GetUserOutput,
  ListUsersInput,
  ListUsersOutput,
} from './functions.schemas.js'

export const getUser = pikkuSessionlessFunc({
  title: 'Get user',
  description: 'Reads the user {userId}',
  input: GetUserInput,
  output: GetUserOutput,
  func: async (_services, { userId }) => ({ name: userId }),
})

export const listUsers = pikkuSessionlessFunc({
  title: 'List users',
  description: 'Lists every user',
  input: ListUsersInput,
  output: ListUsersOutput,
  func: async () => ({ count: 0 }),
})
