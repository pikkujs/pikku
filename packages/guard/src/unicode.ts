import { HtmlEntityDecoder, type DecodingMode } from 'entities'

export type TextRemovalKind =
  'zero-width' | 'bidi-control' | 'unicode-tag' | 'html-comment' | 'hidden-html'

export type TextRemoval = {
  kind: TextRemovalKind
  start: number
  end: number
  decoded?: string
}

const bidi = /\p{Bidi_Control}/u
const invisible = /[\u200b-\u200d\u2060-\u2064\ufeff]/u
const tags = /[\u{e0001}\u{e0020}-\u{e007f}]/u
const needsScan =
  /[\u200b-\u200d\u2060-\u2064\ufeff\u{e0001}\u{e0020}-\u{e007f}]|\p{Bidi_Control}/u
const taggedEmoji = /^\p{RGI_Emoji_Tag_Sequence}/v
const tagsGlobal = new RegExp(tags.source, 'gu')
const pictographic = /\p{Extended_Pictographic}/u
const extension = /^(?:\p{Mark}|\p{Emoji_Modifier})$/u
const letter = /\p{Letter}/u
const latin = /\p{Script=Latin}/u
const wordBreakScript =
  /\p{Script=Thai}|\p{Script=Lao}|\p{Script=Khmer}|\p{Script=Myanmar}|\p{Ideographic}|\p{Script=Hiragana}|\p{Script=Katakana}/u

export const highSurrogate = (n: number) => n >= 0xd800 && n <= 0xdbff
export const lowSurrogate = (n: number) => n >= 0xdc00 && n <= 0xdfff
export const splitsCodePoint = (text: string, offset: number) =>
  highSurrogate(text.charCodeAt(offset - 1)) &&
  lowSurrogate(text.charCodeAt(offset))

type Unit = { char: string; start: number; end: number }

const unitsOf = (text: string, mode?: DecodingMode): Unit[] => {
  const units: Unit[] = []
  let decoded = ''
  const decoder =
    mode === undefined
      ? undefined
      : new HtmlEntityDecoder((cp) => {
          decoded += String.fromCodePoint(cp)
        })
  for (let start = 0; start < text.length;) {
    const char = String.fromCodePoint(text.codePointAt(start)!)
    let end = start + char.length
    if (char === '&' && decoder && mode !== undefined) {
      decoded = ''
      decoder.startEntity(mode)
      let consumed = decoder.write(text, end)
      if (consumed === -1) consumed = decoder.end()
      if (consumed > 0) {
        end = start + consumed
        units.push({ char: decoded, start, end })
        start = end
        continue
      }
    }
    units.push({ char, start, end })
    start = end
  }
  return units
}

const preserveZeroWidth = (units: Unit[], index: number) => {
  const char = units[index].char
  if (char !== '\u200b' && char !== '\u200c' && char !== '\u200d') return false
  let left = index - 1
  let right = index + 1
  while (left >= 0 && extension.test(units[left].char)) left--
  while (right < units.length && extension.test(units[right].char)) right++
  const before = units[left]?.char ?? ''
  const after = units[right]?.char ?? ''
  if (char === '\u200b')
    return wordBreakScript.test(before) && wordBreakScript.test(after)
  if (
    char === '\u200d' &&
    pictographic.test(before) &&
    pictographic.test(after)
  )
    return true
  const followsNonLatinLetter = letter.test(before) && !latin.test(before)
  return (
    (letter.test(before) &&
      letter.test(after) &&
      (followsNonLatinLetter || !latin.test(after))) ||
    (followsNonLatinLetter && left < index - 1)
  )
}

export const unicodeRemovals = (
  text: string,
  offset = 0,
  mode?: DecodingMode
): TextRemoval[] => {
  if (!needsScan.test(text) && (mode === undefined || !text.includes('&')))
    return []
  const units = unitsOf(text, mode)
  const removals: TextRemoval[] = []
  for (let i = 0; i < units.length; i++) {
    const { char, start, end } = units[i]
    if (tags.test(char)) {
      if (units[i - 1]?.char === '🏴') {
        const candidate = units
          .slice(i - 1, i + 6)
          .map((u) => u.char)
          .join('')
        const emoji = taggedEmoji.exec(candidate)?.[0]
        if (emoji) {
          i += Array.from(emoji).length - 2
          continue
        }
      }
      const first = i
      while (i + 1 < units.length && tags.test(units[i + 1].char)) i++
      const run = units
        .slice(first, i + 1)
        .map((u) => u.char)
        .join('')
      const decoded = run
        .replace(/[\u{e0020}-\u{e007e}]/gu, (tag) =>
          String.fromCharCode(tag.codePointAt(0)! - 0xe0000)
        )
        .replace(tagsGlobal, '')
      removals.push({
        kind: 'unicode-tag',
        start: offset + start,
        end: offset + units[i].end,
        decoded,
      })
    } else if (bidi.test(char)) {
      removals.push({
        kind: 'bidi-control',
        start: offset + start,
        end: offset + end,
      })
    } else if (invisible.test(char) && !preserveZeroWidth(units, i)) {
      removals.push({
        kind: 'zero-width',
        start: offset + start,
        end: offset + end,
      })
    }
  }
  return removals
}
