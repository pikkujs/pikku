import { pikkuState } from '../../pikku-state.js'
import { beforeSending, MessageNotSentError } from './failure.js'
import type { DeliveryContext } from './provider.js'
import type { RegisteredProvider } from './registry.js'

/** Delivers a routed message: through the host's service when it injected one, else its provider. */
export const deliverRouted = async (
  provider: string,
  adapter: RegisteredProvider,
  target: unknown,
  content: unknown,
  context: DeliveryContext
): Promise<{ reference?: string }> => {
  const service = pikkuState(
    null,
    'package',
    'singletonServices'
  )?.messageDeliveryService
  if (!service) return adapter.deliver(target, content, context)
  const to = await beforeSending('recipient', () => adapter.destination(target))
  const { deliveryId } = context
  try {
    return (await service.deliver({ provider, to, content, deliveryId })) ?? {}
  } catch (cause) {
    // The provider was never called, so this is never ambiguous.
    throw new MessageNotSentError('unavailable', undefined, { cause })
  }
}
