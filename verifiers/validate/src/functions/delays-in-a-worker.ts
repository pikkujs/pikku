/**
 * Deliberately wrong: a Worker stops after the event that woke it, so none of
 * these timers can be relied on. `pikku validate` is expected to report each
 * one as PKU731, and to leave the mentions in this comment and the strings
 * below alone: setTimeout(a, 1), setInterval(a, 1).
 */
import { setTimeout as sleep } from 'node:timers/promises'

export const pause = async (ms: number): Promise<string> => {
  await sleep(ms)
  setTimeout(() => {}, ms)
  globalThis.setInterval(() => {}, ms)
  return 'setTimeout(not a call)'
}
