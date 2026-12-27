// Expected HTTP mappings are independent of the runtime registry under test.
export const statuses = {
  AgentOutputValidationError: 502,
  AIProviderAuthError: 401,
  AIProviderNotConfiguredError: 503,
  BadGatewayError: 502,
  BadRequestError: 400,
  ConflictError: 409,
  CredentialRejectedError: 403,
  ExpectationFailedError: 417,
  FeatureUnavailableError: 503,
  ForbiddenError: 403,
  GatewayTimeoutError: 504,
  GoneError: 410,
  HTTPVersionNotSupportedError: 505,
  InternalServerError: 500,
  InvalidMiddlewareWireError: 500,
  InvalidOriginError: 403,
  InvalidSessionError: 401,
  LengthRequiredError: 411,
  LocalEnvironmentOnlyError: 403,
  LockedError: 423,
  MaxComputeTimeReachedError: 524,
  MethodNotAllowedError: 405,
  MissingCredentialError: 403,
  MissingSchemaError: 500,
  MissingScopeError: 403,
  MissingServiceError: 501,
  MissingSessionError: 401,
  NetworkHostNotAllowedError: 500,
  NotAcceptableError: 406,
  NotFoundError: 404,
  NotImplementedError: 501,
  PayloadTooLargeError: 413,
  PaymentRequiredError: 402,
  PikkuError: 500,
  PikkuMissingMetaError: 500,
  PreconditionFailedError: 412,
  ProxyAuthenticationRequiredError: 407,
  RangeNotSatisfiableError: 416,
  ReadonlySessionError: 403,
  RequestTimeoutError: 408,
  ServiceUnavailableError: 503,
  SystemRoleImmutableError: 409,
  SystemRoleShadowedError: 409,
  TooManyRequestsError: 429,
  UnauthorizedError: 401,
  UnprocessableContentError: 422,
  UnsupportedMediaTypeError: 415,
  URITooLongError: 414,
  WeakKeyMaterialError: 500,
}

const args = {
  AgentOutputValidationError: ['projectHelper', ['Missing reply']],
  CredentialRejectedError: ['probeRelay', 'connect'],
  FeatureUnavailableError: ['newInvoiceLayout'],
  MissingCredentialError: ['probeRelay', 'apikey'],
  MissingScopeError: ['probe:catalogue:read'],
  NetworkHostNotAllowedError: [
    { host: 'probe.invalid', reason: 'not-allowed' },
    'test',
  ],
  SystemRoleImmutableError: ['visitor', 'update'],
  SystemRoleShadowedError: ['visitor'],
  WeakKeyMaterialError: ['probe', 32, 1],
}

// Installed solely on the disposable platform. No error injection route or
// switch is compiled into the Probe app.
export function probeError(classes, name) {
  if (!Object.hasOwn(statuses, name)) return
  const Failure = classes[name]
  const error = new Failure(...(args[name] ?? []))
  globalThis.__probeUsed('#pikku/error:' + name, Failure)
  throw error
}
