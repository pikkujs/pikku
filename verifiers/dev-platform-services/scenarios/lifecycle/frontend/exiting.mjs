// A frontend dev server that comes up healthy and then dies, so `pikku dev`
// starts its own shutdown without any signal.
import { createServer } from 'node:http'

createServer((_request, response) => {
  response.end('ok')
  setTimeout(() => process.exit(1), 1000)
}).listen(41879)
