/**
 * Starts and stops messaging listeners (long-lived connections such as a
 * chat-platform socket) registered with `wireMessaging`. {@link
 * LocalMessagingService} runs them in the current process.
 */
export interface MessagingService {
  start(): Promise<void>

  stop(): Promise<void>
}
