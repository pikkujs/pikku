import { BaseClusterRelay } from '@pikku/core/services'
import type { NatsConnection } from '@nats-io/transport-node'

export interface NatsClusterRelayOptions {
  subject?: string
  instanceId?: string
}

/** Core NATS broadcasts live messages to every node on the host's connection. */
export class NatsClusterRelay extends BaseClusterRelay {
  private readonly subject: string

  constructor(
    private readonly connection: NatsConnection,
    options: NatsClusterRelayOptions = {}
  ) {
    super(options.instanceId)
    this.subject = options.subject ?? 'pikku.cluster'
    if (!this.subject || /[\s*>]|^\.|\.$|\.\./.test(this.subject))
      throw new Error('A cluster relay needs a concrete NATS subject')
  }

  protected async listen(receive: (payload: string) => void) {
    const subscription = this.connection.subscribe(this.subject, {
      callback(error, message) {
        if (!error) receive(message.string())
      },
    })
    try {
      await this.connection.flush()
      return () => subscription.unsubscribe()
    } catch (error) {
      subscription.unsubscribe()
      throw error
    }
  }

  protected async send(payload: string) {
    this.connection.publish(this.subject, payload)
  }
}
