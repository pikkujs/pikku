// Ensure HTTP metadata is loaded before calling wireHTTP
import '../.pikku/http/pikku-http-wirings-meta.gen.js'

import { wireHTTP } from '#pikku/http'
import { clearItems, readItems } from './functions.js'

wireHTTP({ method: 'get', route: '/items', func: readItems, auth: false })
wireHTTP({ method: 'delete', route: '/items', func: clearItems, auth: false })
