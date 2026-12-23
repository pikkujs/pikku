import { BaseClusterRelay } from '@pikku/core/services'
import postgres from 'postgres'

export interface PgNotifyClient {
  listen(
    channel: string,
    onNotify: (payload: string) => void
  ): Promise<{ unlisten(): Promise<void> }>
  notify(channel: string, payload: string): Promise<unknown>
}

export interface PgClusterRelayOptions {
  channel?: string
  instanceId?: string
}

// oxlint-disable-next-line pikku/no-exported-constants -- PostgreSQL rejects NOTIFY payloads of 8000 bytes or more.
export const PG_NOTIFY_MAX_BYTES = 8000

/** One LISTEN subscription per node. Clients supplied by the host stay open. */
export class PgClusterRelay extends BaseClusterRelay {
  private readonly channel: string
  private readonly sql: PgNotifyClient
  private readonly owned?: ReturnType<typeof postgres>

  constructor(
    connection: string | PgNotifyClient,
    options: PgClusterRelayOptions = {}
  ) {
    super(options.instanceId)
    this.channel = options.channel ?? 'pikku_cluster'
    if (typeof connection === 'string') {
      this.owned = postgres(connection, { max: 1 })
      this.sql = this.owned
    } else {
      this.sql = connection
    }
  }

  protected async listen(receive: (payload: string) => void) {
    const subscription = await this.sql.listen(this.channel, receive)
    return () => subscription.unlisten()
  }

  protected async send(payload: string, topic: string) {
    const bytes = Buffer.byteLength(payload)
    if (bytes >= PG_NOTIFY_MAX_BYTES) {
      throw new Error(
        `Event on "${topic}" is ${bytes} bytes as a Postgres NOTIFY payload. The limit is ${PG_NOTIFY_MAX_BYTES - 1}. Publish an id and fetch the record on the receiving instance.`
      )
    }
    await this.sql.notify(this.channel, payload)
  }

  override async stop() {
    try {
      await super.stop()
    } finally {
      await this.owned?.end()
    }
  }
}
