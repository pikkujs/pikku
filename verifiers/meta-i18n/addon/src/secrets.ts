import { defineSecret } from '#pikku/addon/secrets'
import { GreeterToken } from './greet.schemas.js'

defineSecret({
  name: 'GREETER_TOKEN',
  displayName: 'Greeter token',
  description: 'The token the greeter signs in with',
  secretId: 'GREETER_TOKEN',
  schema: GreeterToken,
})
