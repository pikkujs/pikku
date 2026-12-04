import { DecodingMode } from 'entities'
import {
  defaultTreeAdapter as tree,
  html,
  parse,
  parseFragment,
  type DefaultTreeAdapterTypes as Nodes,
} from 'parse5'
import { unicodeRemovals, type TextRemoval } from './unicode.js'

const hiddenDeclaration =
  /^(?:display\s*:\s*none|(?:content-)?visibility\s*:\s*hidden|visibility\s*:\s*collapse|opacity\s*:\s*(?:0+(?:\.0*)?|\.0+)%?)\s*(?:!\s*important)?$/i
const cssToken =
  /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\\[\s\S]|[();]|[^"'\\/();]+|./gs

const hiddenStyle = (style: string) => {
  let depth = 0
  let declaration = ''
  for (const [token] of style.matchAll(cssToken)) {
    if (token === '(') depth++
    if (token === ')' && depth > 0) depth--
    if (token === ';' && depth === 0) {
      if (hiddenDeclaration.test(declaration.trim())) return true
      declaration = ''
    } else {
      declaration += token.startsWith('/*') ? ' ' : token
    }
  }
  return hiddenDeclaration.test(declaration.trim())
}

const withoutControls = (value: string) =>
  value.replace(/[\u200b-\u200d\u2060-\u2064\ufeff]|\p{Bidi_Control}/gu, '')

const isHidden = (node: Nodes.Element) => {
  if (node.tagName === 'template' && node.namespaceURI === html.NS.HTML)
    return true
  return node.attrs.some(({ name, value, namespace }) => {
    if (namespace) return false
    switch (withoutControls(name)) {
      case 'hidden':
        return true
      case 'aria-hidden':
        return withoutControls(value).trim().toLowerCase() === 'true'
      case 'type':
        return (
          node.tagName === 'input' &&
          withoutControls(value).toLowerCase() === 'hidden'
        )
      case 'style':
        return hiddenStyle(withoutControls(value))
      default:
        return false
    }
  })
}

const rawText = new Set([
  'script',
  'style',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'plaintext',
])

type Range = { start: number; end: number }
type Region = Range & { mode?: DecodingMode; removal?: TextRemoval }

const regionsOf = (source: string): Region[] => {
  const options = { sourceCodeLocationInfo: true }
  const root = /<(?:html|head|body)(?=[\t\n\f\r />])|<!doctype/i.test(source)
    ? parse(source, options)
    : parseFragment(source, options)
  const pending = [...root.childNodes]
  const regions: Region[] = []
  const range = (loc: { startOffset: number; endOffset: number }) => ({
    start: loc.startOffset,
    end: loc.endOffset,
  })
  while (pending.length > 0) {
    const node = pending.pop()!
    const loc = node.sourceCodeLocation
    if (tree.isCommentNode(node) && loc) {
      const offsets = range(loc)
      regions.push({
        ...offsets,
        removal: { ...offsets, kind: 'html-comment' },
      })
    } else if (tree.isTextNode(node) && loc) {
      const parent = node.parentNode
      if (
        !parent ||
        !tree.isElementNode(parent) ||
        parent.namespaceURI !== html.NS.HTML ||
        !rawText.has(parent.tagName)
      ) {
        regions.push({ ...range(loc), mode: DecodingMode.Legacy })
      }
    } else if (tree.isElementNode(node)) {
      const loc = node.sourceCodeLocation
      if (loc && isHidden(node)) {
        const offsets = range(loc)
        regions.push({
          ...offsets,
          removal: { ...offsets, kind: 'hidden-html' },
        })
      } else {
        for (const attr of Object.values(loc?.attrs ?? {})) {
          regions.push({ ...range(attr), mode: DecodingMode.Attribute })
        }
        for (const child of node.childNodes) pending.push(child)
      }
    }
  }
  return regions
}

export const htmlRemovals = (source: string): TextRemoval[] => {
  const regions = regionsOf(source)
  const htmlEdits = regions.flatMap((region) =>
    region.removal ? [region.removal] : []
  )
  const boundaries = [
    0,
    source.length,
    ...regions.flatMap(({ start, end }) => [start, end]),
  ]
  boundaries.sort((a, b) => a - b)
  const starts = [...regions].sort((a, b) => a.start - b.start)
  const edits: TextRemoval[] = []
  let removalEnd = 0
  let entityEnd = 0
  let mode: DecodingMode | undefined
  let next = 0
  for (let i = 0; i + 1 < boundaries.length; i++) {
    const start = boundaries[i]
    const end = boundaries[i + 1]
    while (next < starts.length && starts[next].start === start) {
      const region = starts[next++]
      if (region.removal) removalEnd = Math.max(removalEnd, region.end)
      else if (region.end > entityEnd) {
        entityEnd = region.end
        mode = region.mode
      }
    }
    if (end > start && start >= removalEnd) {
      for (const edit of unicodeRemovals(
        source.slice(start, end),
        start,
        start < entityEnd ? mode : undefined
      ))
        edits.push(edit)
    }
  }
  return [...htmlEdits, ...edits].sort(
    (a, b) => a.start - b.start || b.end - a.end
  )
}
