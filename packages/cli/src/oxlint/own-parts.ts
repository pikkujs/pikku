/**
 * `own-part: <why>` in a comment above an element says why it is made by hand
 * instead of with the component library. The lint rules, `pikku validate
 * --explain` and the Vite plugin all read the comments through here. Only the
 * rules know whether the text is a comment, so a list is exact once lint passes.
 */

export type OwnPart = {
  /** The line the comment starts on, counting from 1. */
  line: number
  /** Where the comment starts, and where the code it is above starts. */
  start: number
  next: number
  /** Empty when the comment gives no reason; the rules then refuse it. */
  why: string
}

/** A comment on a line of its own; in JSX it is wrapped in braces. */
const OPENING = /^[ \t]*(\{[ \t]*)?(\/\/|\/\*\*?)[ \t]*own-part:/gm

/** A second `//` line goes on with the reason, unless it is there for a tool. */
const MORE =
  /^\r?\n[ \t]*\/\/(?![ \t]*(?:own-part:|@ts-|(?:es|ox|bun)lint-|biome-|prettier-))[^\n]*/

/** Whitespace, the brace closing a JSX comment, and further comments. */
const GAP = /^(?:\s|\/\/[^\n]*|\{?[ \t]*\/\*[\s\S]*?\*\/[ \t]*\}?)*/

/** Every `own-part:` comment in a source file, in order. */
export const ownPartsIn = (source: string): OwnPart[] =>
  [...source.matchAll(OPENING)].map((match) => {
    const [opening, brace, kind] = match
    const from = match.index + opening.length
    let end: number
    let body: string
    if (kind === '//') {
      end = from + source.slice(from).match(/^[^\n]*/)![0].length
      if (source.slice(from, end).trim()) {
        for (let more; (more = source.slice(end).match(MORE));) {
          end += more[0].length
        }
      }
      body = source.slice(from, end)
    } else {
      const close = source.indexOf('*/', from)
      body = source.slice(from, close < 0 ? undefined : close)
      end = close < 0 ? source.length : close + 2
    }
    if (brace) end += source.slice(end).match(/^\s*\}?/)![0].length
    return {
      line: source.slice(0, match.index).split('\n').length,
      start: match.index + opening.indexOf(kind!),
      next: end + source.slice(end).match(GAP)![0].length,
      why: body
        .split('\n')
        .map((part) => part.replace(/^\s*(?:\/\/|\*)/, '').trim())
        .filter(Boolean)
        .join(' '),
    }
  })
