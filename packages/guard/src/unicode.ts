import { HtmlEntityDecoder, type DecodingMode } from 'entities'

export type TextRemovalKind =
  'zero-width' | 'bidi-control' | 'unicode-tag' | 'html-comment' | 'hidden-html'

export type RemoveText = (
  kind: TextRemovalKind,
  start: number,
  end: number,
  decodedTags?: string
) => void

const bidi = /\p{Bidi_Control}/u
// TAB, LF and CR are the only C0/C1 controls allowed through.
const ignore =
  /[\p{Default_Ignorable_Code_Point}\p{Private_Use}[\p{Control}--[\t\n\r]]\ufff9-\ufffb]/v
const candidates = new RegExp(
  `\\p{RGI_Emoji}|[\\u{e0001}\\u{e0020}-\\u{e007f}]+|${ignore.source}`,
  'gv'
)
const tag = /[\u{e0001}\u{e0020}-\u{e007f}]/u
const marks = /\p{Mark}/u
const arabicLetter = /[\p{Script_Extensions=Arabic}&&\p{Letter}]/v
const virama =
  /[\u094d\u09cd\u0a4d\u0acd\u0b4d\u0bcd\u0c4d\u0ccd\u0d3b\u0d3c\u0d4d\u0dca\u1039\u103a\u17d2]/u
const wordBreakScript =
  /\p{Script=Thai}|\p{Script=Lao}|\p{Script=Khmer}|\p{Script=Myanmar}|\p{Ideographic}|\p{Script=Hiragana}|\p{Script=Katakana}/u

export const highSurrogate = (n: number) => n >= 0xd800 && n <= 0xdbff
export const lowSurrogate = (n: number) => n >= 0xdc00 && n <= 0xdfff
export const splitsCodePoint = (text: string, offset: number) =>
  highSurrogate(text.charCodeAt(offset - 1)) &&
  lowSurrogate(text.charCodeAt(offset))

const charAt = (text: string, index: number) => {
  const cp = text.codePointAt(index)
  return cp === undefined ? '' : String.fromCodePoint(cp)
}

const writingJoiner = (text: string, index: number, char: string) => {
  if (char !== '\u200b' && char !== '\u200c' && char !== '\u200d') return false
  if (char !== '\u200b' && virama.test(text[index - 1] ?? '')) return true
  if (char === '\u200d') return false
  let left = index
  let right = index + 1
  let before: string
  let after: string
  do {
    left -= splitsCodePoint(text, left - 1) ? 2 : 1
    before = charAt(text, left)
  } while (marks.test(before) && !ignore.test(before))
  for (;;) {
    after = charAt(text, right)
    if (!marks.test(after) || ignore.test(after)) break
    right += after.length
  }
  const script = char === '\u200b' ? wordBreakScript : arabicLetter
  return script.test(before) && script.test(after)
}

const decodeEntities = (source: string, mode: DecodingMode) => {
  let decoded = ''
  let text = ''
  let cursor = 0
  // Store decoded/source spans only for entities; plain runs need no offset table.
  const entityOffsets: number[] = []
  const decoder = new HtmlEntityDecoder((cp) => {
    decoded += String.fromCodePoint(cp)
  })
  for (
    let amp = source.indexOf('&');
    amp !== -1;
    amp = source.indexOf('&', Math.max(cursor, amp + 1))
  ) {
    decoded = ''
    decoder.startEntity(mode)
    let consumed = decoder.write(source, amp + 1)
    if (consumed === -1) consumed = decoder.end()
    if (consumed <= 0) continue
    text += source.slice(cursor, amp)
    cursor = amp + consumed
    entityOffsets.push(text.length, text.length + decoded.length, amp, cursor)
    text += decoded
  }
  return { text: text + source.slice(cursor), entityOffsets }
}

export const scanUnicode = (
  source: string,
  remove: RemoveText,
  offset = 0,
  mode?: DecodingMode
) => {
  const decoded =
    mode !== undefined && source.includes('&')
      ? decodeEntities(source, mode)
      : undefined
  const text = decoded?.text ?? source
  if (!ignore.test(text)) return
  const entities = decoded?.entityOffsets
  let entity = 0
  const sourceIndex = (index: number, end: boolean) => {
    if (!entities) return offset + index
    while (entity < entities.length && index >= entities[entity + 1])
      entity += 4
    if (entity < entities.length && index >= entities[entity]) {
      return (
        offset + entities[entity + (end && index > entities[entity] ? 3 : 2)]
      )
    }
    const delta = entity === 0 ? 0 : entities[entity - 1] - entities[entity - 3]
    return offset + index + delta
  }
  // The RGI match consumes complete emoji before scanning their internal ignorables.
  for (const match of text.matchAll(candidates)) {
    const chars = match[0]
    if (
      !ignore.test(charAt(chars, 0)) ||
      writingJoiner(text, match.index, chars)
    )
      continue
    const start = sourceIndex(match.index, false)
    const end = sourceIndex(match.index + chars.length, true)
    if (tag.test(chars)) {
      const sample = chars
        .slice(0, 256)
        .replace(/[\u{e0020}-\u{e007e}]/gu, (cp) =>
          String.fromCharCode(cp.codePointAt(0)! - 0xe0000)
        )
        .replace(/[^ -~]/gu, '')
      remove('unicode-tag', start, end, sample)
    } else {
      remove(bidi.test(chars) ? 'bidi-control' : 'zero-width', start, end)
    }
  }
}
