/** `String(value)`, but an object is written out as JSON instead of `[object Object]`. */
export const toText = (value: unknown): string => {
  // eslint-disable-next-line typescript/no-base-to-string -- the next line replaces what an object gives here
  const text = String(value)
  return text === '[object Object]' ? JSON.stringify(value) : text
}
