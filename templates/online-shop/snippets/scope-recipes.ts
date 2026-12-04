import { hasScopes } from '@sdk/api/pikku-scope-client.gen.js'

export const showRefundButton = (scopes: readonly string[]) =>
  // @snippet start hasScopes
  hasScopes(['orders:refund'], scopes)
// @snippet end hasScopes
