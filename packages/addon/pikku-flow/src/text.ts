/** `String(value)`, but an object is written out as JSON instead of `[object Object]` where JSON can hold it. */
export const toText = (value: unknown): string => {
  const text = String(value)
  if (typeof value === 'string' || text !== '[object Object]') return text
  try {
    return JSON.stringify(value) ?? text
  } catch {
    return text
  }
}
