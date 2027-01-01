/** A message ready to go out, and the way it goes (`provider`, the name it is wired by). */
export type OutgoingMessage =
  /** Sent through a route: rendered for `provider`, to one recipient. */
  | { provider: string; to: unknown; content: unknown; deliveryId: string }
  /**
   * Sent directly, such as `messaging.email.send(input)`. `input` is a list
   * when `send` was given more than one argument.
   */
  | { provider: string; input: unknown }

/**
 * Delivers what the app sends with `messaging`, in place of its providers. A
 * host injects one to keep the messages of an app that is being built; without
 * one each provider sends its own.
 */
export interface MessageDeliveryService {
  /**
   * The `reference` it answers is what the app is told. When it throws the send
   * fails: the message never goes to the provider instead.
   */
  deliver(message: OutgoingMessage): Promise<{ reference?: string } | void>
}
