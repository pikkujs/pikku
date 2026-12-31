import type { RequestHandler } from 'express'

import type { Logger } from '@pikku/core/services'
import type { RunHTTPWiringOptions } from '@pikku/core/http'
import { fetchData } from '@pikku/core/http'
import { logRoutes as logRegisterRoutes } from '@pikku/core/http'
import { compileAllSchemas } from '@pikku/core/schema'
import { ExpressPikkuHTTPRequest } from './express-pikku-http-request.js'
import { ExpressPikkuHTTPResponse } from './express-pikku-http-response.js'

/**
 * Arguments for configuring the Pikku middleware.
 */
type PikkuMiddlewareArgs = RunHTTPWiringOptions & {
  logger: Logger
  logRoutes?: boolean
  loadSchemas?: boolean
  coerceDataFromSchema?: boolean
}

/**
 * Creates Express middleware for handling requests using the Pikku framework.
 * A request Pikku answers ends there; one it does not handle (an unmatched route
 * with `respondWith404: false`) goes on to the next handler untouched.
 *
 * @param options - The configuration options for the middleware.
 * @returns The Express middleware function.
 */
export const pikkuExpressMiddleware = ({
  logger,
  respondWith404,
  logRoutes,
  loadSchemas,
  coerceDataFromSchema,
  ...runOptions
}: PikkuMiddlewareArgs): RequestHandler => {
  if (logRoutes) {
    logRegisterRoutes(logger)
  }
  if (loadSchemas) {
    compileAllSchemas(logger)
  }

  return async (req, res, next) => {
    const request = new ExpressPikkuHTTPRequest(req, {
      maxBodySize: runOptions.maxBodySize,
    })
    const response = new ExpressPikkuHTTPResponse(res)
    await fetchData(request, response, {
      respondWith404,
      coerceDataFromSchema,
      ...runOptions,
    })
    // A request Pikku did not handle (no matching route and `respondWith404`
    // off) is left untouched for the next handler; one it answered is not
    // passed on, since a later handler would write to a finished response.
    if (!response.answered) {
      next()
      return
    }
    response.flush()
  }
}
