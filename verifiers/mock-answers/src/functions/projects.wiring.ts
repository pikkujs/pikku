import { wireHTTP } from '#pikku/http'
import { ref } from '#pikku/function'
import { addHTTPMiddleware } from '@pikku/core/http'
import { cors } from '@pikku/core/middleware'
import {
  exportProjects,
  getProject,
  internalNote,
  listProjects,
  listSources,
  ping,
  projectCard,
} from './projects.functions.js'

addHTTPMiddleware('*', [cors({ origin: true })])

wireHTTP({
  method: 'post',
  route: '/projects/get',
  func: getProject,
  auth: false,
})
wireHTTP({ method: 'get', route: '/projects', func: listProjects, auth: false })

wireHTTP({
  method: 'get',
  route: '/projects/:key/card',
  func: projectCard,
  auth: false,
})
wireHTTP({ method: 'get', route: '/internal', func: internalNote, auth: false })
wireHTTP({
  method: 'get',
  route: '/projects/export.csv',
  func: exportProjects,
  auth: false,
  returnsJSON: false,
})
wireHTTP({ method: 'get', route: '/sources', func: listSources, auth: false })
wireHTTP({ method: 'get', route: '/ping', func: ping, auth: false })

// How a real app wires an addon function: a project route that references it by its namespaced id.
wireHTTP({
  method: 'post',
  route: '/ext/goodbye',
  func: ref('ext:goodbye'),
  auth: false,
})
