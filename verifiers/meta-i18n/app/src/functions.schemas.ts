import { z } from 'zod'

export const GetUserInput = z.object({ userId: z.string() })
export const GetUserOutput = z.object({ name: z.string() })
export const ListUsersInput = z.object({})
export const ListUsersOutput = z.object({ count: z.number() })
export const SlackCredentials = z.string()
