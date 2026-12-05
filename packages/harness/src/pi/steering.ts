/**
 * Messages a person sends while an agent builds. Hand the same channel to `piAgent` and to whatever
 * receives the messages: one sent while Pi runs steers it, and one sent between attempts is added to
 * the next attempt's message. Messages are held in memory, so those not yet delivered are lost with
 * the process.
 */
export type PiSteering = {
  send: (message: string) => void
  /** Takes the messages that are waiting for an attempt. */
  take: () => string[]
  /** Delivers messages to `deliver` until the returned function is called. */
  attach: (deliver: (message: string) => void) => () => void
}

export const piSteering = (): PiSteering => {
  let waiting: string[] = []
  let sink: ((message: string) => void) | undefined
  return {
    send: (message) => {
      if (sink) sink(message)
      else waiting.push(message)
    },
    take: () => waiting.splice(0),
    attach: (deliver) => {
      sink = deliver
      for (const message of waiting.splice(0)) deliver(message)
      return () => {
        if (sink === deliver) sink = undefined
      }
    },
  }
}
