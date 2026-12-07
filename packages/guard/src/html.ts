import { DecodingMode } from 'entities'
import {
  defaultTreeAdapter as tree,
  html,
  parse,
  parseFragment,
  type DefaultTreeAdapterTypes as Nodes,
} from 'parse5'
import { scanUnicode, type RemoveText } from './unicode.js'

const cssEscape = /\\(?:([0-9a-f]{1,6})(?:\r\n|[\t\n\f\r ])?|(\r\n|[\s\S]))/gi
const cssToken =
  /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\\[0-9a-f]{1,6}(?:\r\n|[\t\n\f\r ])?|\\(?:\r\n|[\s\S])|[();:]|[^"'\\/();:]+|./gis
const unescapeCss = (text: string) =>
  text
    .replace(cssEscape, (_, hex: string | undefined, escaped: string) => {
      if (!hex) return /^[\r\n\f]/.test(escaped) ? '' : escaped
      const cp = Number.parseInt(hex, 16)
      return cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)
        ? '\ufffd'
        : String.fromCodePoint(cp)
    })
    .trim()
    .toLowerCase()

const declarationsOf = (style: string) => {
  const declarations = new Map<string, string[]>()
  let depth = 0
  let property = ''
  let value = ''
  let hasColon = false
  const commit = () => {
    if (hasColon) {
      const name = unescapeCss(property)
      const decoded = unescapeCss(value)
        .replace(/!\s*important$/, '')
        .trim()
      const values = declarations.get(name)
      if (values) values.push(decoded)
      else declarations.set(name, [decoded])
    }
    property = value = ''
    hasColon = false
  }
  for (const [token] of style.matchAll(cssToken)) {
    if (token === '(') depth++
    if (token === ')' && depth > 0) depth--
    if (depth === 0 && token === ';') commit()
    else if (depth === 0 && token === ':' && !hasColon) hasColon = true
    else if (hasColon) value += token.startsWith('/*') ? ' ' : token
    else property += token.startsWith('/*') ? ' ' : token
  }
  commit()
  return declarations
}

const zeroLength = /^[+-]?(?:0+(?:\.0*)?|\.0+)(?:px|em|rem|ex|ch|vw|vh|pt|%)?$/
const farNegative = (value: string) => {
  const match = /^(-\d+(?:\.\d+)?)(px|em|rem|%|vw|vh)$/.exec(value)
  if (!match) return false
  return Number(match[1]) <= (match[2] === 'px' ? -1000 : -100)
}

const functionArgs = (value: string, name: string) =>
  value.startsWith(`${name}(`) && value.endsWith(')')
    ? value.slice(name.length + 1, -1).trim()
    : undefined

const sameEdge = (a: string, b: string) =>
  (a === b && /^-?(?:\d+(?:\.\d+)?|\.\d+)[a-z%]*$/.test(a)) ||
  (zeroLength.test(a) && zeroLength.test(b))

const emptyRect = (value: string) => {
  const rect = functionArgs(value, 'rect')?.split(/\s*,\s*|\s+/)
  return (
    rect?.length === 4 &&
    (sameEdge(rect[0], rect[2]) || sameEdge(rect[1], rect[3]))
  )
}

const emptyClipPath = (path: string) => {
  const inset = functionArgs(path, 'inset')
    ?.split(/\s+round\b/, 1)[0]
    .split(/\s+/)
  if (inset && inset.length <= 4) {
    const [top, right = top, bottom = top, left = right] = inset.map((value) =>
      /^\d+(?:\.\d+)?%$/.test(value) ? Number.parseFloat(value) : 0
    )
    if (top + bottom >= 100 || left + right >= 100) return true
  }
  if (zeroLength.test(functionArgs(path, 'circle')?.split(/\s/, 1)[0] ?? ''))
    return true
  const ellipse = functionArgs(path, 'ellipse')?.split(/\s+/, 2)
  if (ellipse?.length === 2 && ellipse.some((axis) => zeroLength.test(axis)))
    return true
  const polygon = functionArgs(path, 'polygon')
    ?.split(',')
    .map((point) => point.trim().split(/\s+/))
  if (polygon?.[0].length === 1 && /^(?:nonzero|evenodd)$/.test(polygon[0][0]))
    polygon.shift()
  return (
    polygon !== undefined &&
    polygon.length >= 3 &&
    polygon.every((point) => point.length === 2) &&
    [0, 1].some((axis) =>
      polygon.every((point) => sameEdge(point[axis], polygon[0][axis]))
    )
  )
}

const tinyOpacity = (value: string) => {
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(%?)$/.exec(value)
  return match !== null && Number(match[1]) / (match[2] ? 100 : 1) <= 0.01
}

const zeroScale =
  /(?:^|\)\s*)scale\(\s*[+-]?(?:0+(?:\.0*)?|\.0+)%?\s*(?:,\s*[+-]?(?:0+(?:\.0*)?|\.0+)%?\s*)?\)/

const hiddenStyle = (style: string) => {
  const declarations = declarationsOf(style)
  const has = (
    name: string,
    test: string | RegExp | ((value: string) => boolean)
  ) =>
    declarations
      .get(name)
      ?.some((value) =>
        typeof test === 'string'
          ? value === test
          : test instanceof RegExp
            ? test.test(value)
            : test(value)
      ) ?? false
  return (
    has('display', 'none') ||
    has('visibility', /^(hidden|collapse)$/) ||
    has('content-visibility', 'hidden') ||
    has('opacity', tinyOpacity) ||
    has('font-size', zeroLength) ||
    has('color', 'transparent') ||
    (has('position', /^(absolute|fixed)$/) &&
      ['top', 'left', 'right', 'bottom', 'inset'].some((side) =>
        has(side, farNegative)
      )) ||
    has('clip', emptyRect) ||
    has('clip-path', emptyClipPath) ||
    (['width', 'height', 'max-width', 'max-height'].some((size) =>
      has(size, zeroLength)
    ) &&
      has('overflow', /^(?:hidden|clip)(?:\s+(?:hidden|clip))?$/)) ||
    has('transform', zeroScale) ||
    has('scale', /^(?:0|0%)$/) ||
    has('text-indent', farNegative)
  )
}

const isHidden = (node: Nodes.Element) => {
  if (node.tagName === 'template' && node.namespaceURI === html.NS.HTML)
    return true
  return node.attrs.some(({ name, value, namespace }) => {
    if (namespace) return false
    switch (name) {
      case 'hidden':
        return true
      case 'display':
        return (
          node.namespaceURI === html.NS.SVG &&
          value.trim().toLowerCase() === 'none'
        )
      case 'type':
        return node.tagName === 'input' && value.toLowerCase() === 'hidden'
      case 'style':
        return hiddenStyle(value)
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
type Region = Range & {
  mode?: DecodingMode
  removal?: 'html-comment' | 'hidden-html'
}

const locationTree: typeof tree = {
  ...tree,
  // The scrubber reads source spans, so do not accumulate a second copy of text in the tree.
  insertText: (parent) => tree.insertText(parent, ''),
  insertTextBefore: (parent, _text, reference) =>
    tree.insertTextBefore(parent, '', reference),
}

const regionsOf = (source: string): Region[] => {
  const options = { sourceCodeLocationInfo: true, treeAdapter: locationTree }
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
        removal: 'html-comment',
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
          removal: 'hidden-html',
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

export const scanHtml = (source: string, remove: RemoveText) => {
  const regions = regionsOf(source)
  const boundaries = [
    0,
    source.length,
    ...regions.flatMap(({ start, end }) => [start, end]),
  ]
  boundaries.sort((a, b) => a - b)
  const starts = regions.sort((a, b) => a.start - b.start || b.end - a.end)
  let removalEnd = 0
  let entityEnd = 0
  let mode: DecodingMode | undefined
  let next = 0
  for (let i = 0; i + 1 < boundaries.length; i++) {
    const start = boundaries[i]
    const end = boundaries[i + 1]
    while (next < starts.length && starts[next].start === start) {
      const region = starts[next++]
      if (region.removal) {
        remove(region.removal, region.start, region.end)
        removalEnd = Math.max(removalEnd, region.end)
      } else if (region.end > entityEnd) {
        entityEnd = region.end
        mode = region.mode
      }
    }
    if (end > start && start >= removalEnd) {
      scanUnicode(
        source.slice(start, end),
        remove,
        start,
        start < entityEnd ? mode : undefined
      )
    }
  }
}
