import { pikkuCLICommand, wireCLI } from '#pikku/cli'
import { ping } from './functions/app.functions.js'

wireCLI({
  program: 'markers',
  commands: {
    ping: pikkuCLICommand({ func: ping, description: 'Ping the app' }),
  },
})
