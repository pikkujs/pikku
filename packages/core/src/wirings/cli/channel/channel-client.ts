type Write = () => Promise<void> | void
type Receiver<T> = (message: T) => void

/** A CLI invocation owns one socket. Stop accepting frames immediately on
 * completion, then wait for all writes accepted before that point. */
export function runChannelClient<Message, Result>({
  socket,
  subscribe,
  unsubscribe,
  send,
  receive,
  closed,
  stop,
}: {
  socket: WebSocket
  subscribe: (handler: Receiver<Message>) => void
  unsubscribe: (handler: Receiver<Message>) => void
  send: () => void | Promise<void>
  receive: (
    message: Message,
    write: (render: Write) => void,
    complete: (result: Result) => void
  ) => void
  closed: Result
  stop?: () => void
}): Promise<Result> {
  return new Promise((resolve, reject) => {
    let ended = false
    let pending = Promise.resolve()
    const cleanup = () => {
      if (ended) return false
      ended = true
      stop?.()
      unsubscribe(handler)
      socket.removeEventListener?.('open', open)
      socket.removeEventListener?.('close', close)
      socket.removeEventListener?.('error', fail)
      try {
        socket.close()
      } catch {
        // The socket may already be closing.
      }
      return true
    }
    const fail = (reason: unknown) => {
      if (cleanup()) reject(reason)
    }
    const complete = (result: Result) => {
      if (cleanup()) pending.then(() => resolve(result), reject)
    }
    const close = () => complete(closed)
    const write = (render: Write) => {
      pending = pending.then(render)
      // A renderer can fail before the server sends a completion frame.
      pending.catch(fail)
    }
    const handler = (message: Message) => {
      if (!ended) receive(message, write, complete)
    }
    const open = () => {
      if (ended) return
      try {
        Promise.resolve(send()).catch(fail)
      } catch (error) {
        fail(error)
      }
    }
    subscribe(handler)
    socket.addEventListener('close', close)
    socket.addEventListener('error', fail)
    if (socket.readyState === 1) open()
    else if (socket.readyState === 0)
      socket.addEventListener('open', open, { once: true })
    else close()
  })
}
