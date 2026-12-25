/**
 * `own-part: <why>` in a comment above an element says why it is made by hand
 * instead of with the component library. The lint rules and the Vite plugin
 * both read the comments through here, so the list a review reads is exactly
 * what the rules let through.
 */

export type OwnPart = {
  /** Where the comment starts, and the line it ends on. Lines count from 1. */
  line: number
  endLine: number
  /** Empty when the comment gives no reason; the rules then refuse it. */
  why: string
}

const OPENING = /(\/\/|\/\*\*?)[ \t]*own-part:/g

/** Every `own-part:` comment in a source file, in order. */
export const ownPartsIn = (source: string): OwnPart[] =>
  [...source.matchAll(OPENING)].map((match) => {
    const text = source.slice(match.index + match[0].length)
    const body =
      match[1] === '//'
        ? text.match(/^[^\n]*(?:\n[ \t]*\/\/(?![ \t]*own-part:)[^\n]*)*/)![0]
        : text.split('*/', 1)[0]!
    const line = source.slice(0, match.index).split('\n').length
    return {
      line,
      endLine: line + body.split('\n').length - 1,
      why: body
        .split('\n')
        .map((part) => part.replace(/^\s*(?:\/\/|\*)/, '').trim())
        .filter(Boolean)
        .join(' '),
    }
  })
