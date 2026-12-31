let lastTime = 0
let sequence = 0

const hex = (value: number, width: number) =>
  value.toString(16).padStart(width, '0')

/**
 * An id that sorts in the order this process generated it, so readings recorded
 * at the same timestamp keep their recording order.
 */
export const observationId = () => {
  const now = Date.now()
  if (now > lastTime) {
    lastTime = now
    sequence = 0
  } else {
    sequence++
  }
  const random = crypto.getRandomValues(new Uint32Array(2))
  return `${hex(lastTime, 12)}-${hex(sequence, 8)}-${hex(random[0]!, 8)}${hex(random[1]!, 8)}`
}
