import { DEFAULT_MAX_INPUT_LENGTH, scrub } from '../packages/guard/src/scrub.js'

const scenario = process.argv[2]
const article = `<article><h2>Product details</h2><p>${'Ordinary visible page copy. '.repeat(24)}</p><!-- metadata --></article>`
const html = scenario !== 'invisible-text'
const startTag = html ? '<main>' : ''
const endTag = html ? '</main>' : ''
const unit = scenario === 'html' ? article : 'a\u200b'
if (
  scenario !== 'html' &&
  scenario !== 'invisible-html' &&
  scenario !== 'invisible-text'
) {
  throw new Error('Choose html, invisible-html, or invisible-text')
}
const bodyLength = DEFAULT_MAX_INPUT_LENGTH - startTag.length - endTag.length
const input =
  startTag +
  unit.repeat(Math.floor(bodyLength / unit.length)) +
  'a'.repeat(bodyLength % unit.length) +
  endTag
const start = performance.now()
const result = scrub(input, { format: html ? 'html' : 'text' })
const elapsedMs = performance.now() - start
if (
  !result.content.length ||
  !result.removals.some(({ kind }) => kind === 'length-limit')
) {
  throw new Error('Expected non-empty, capped output')
}
console.log({
  scenario,
  inputCodeUnits: input.length,
  outputCodeUnits: result.content.length,
  elapsedMs: Math.round(elapsedMs),
})
