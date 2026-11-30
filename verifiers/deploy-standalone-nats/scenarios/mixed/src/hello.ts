import { pikkuSessionlessFunc } from '#pikku/function'
import { wireHTTP } from '#pikku/http'

/** Two backends of one project, each deployed by a different provider. */
export const hello = pikkuSessionlessFunc<void, { hello: true }>({
  auth: false,
  func: async () => ({ hello: true }),
})

wireHTTP({ method: 'get', route: '/hello', auth: false, func: hello })
