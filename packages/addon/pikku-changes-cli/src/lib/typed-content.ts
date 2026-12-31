import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { CloudPreconditionError } from '@pikku/cli/addon-support'
import {
  isCloneProject,
  isWebsiteReference,
  REFERENCES_DIR,
} from './page-reference.js'
import type { Git } from './page-gate.js'

/**
 * A clone's page text is data: a script imports it from the reference's
 * `content/` into the database. Prompt text saying so did not stop a model
 * typing it into a dev seed or a component, where the owner cannot edit it and
 * a published app does not have it. So `done` looks for the original's
 * sentences in the project's own files and refuses.
 */

/** Shorter runs are headings, labels and stock phrases, which code may repeat. */
const SENTENCE = 80
/** A copy is a run of this many words, wherever in the text it starts. */
const WORDS = 12
const SOURCE = /\.(tsx?|jsx?|json|sql|md|html|ya?ml)$/
/** Fixtures and tests may quote the site: neither is what the app shows. */
const FIXTURE =
  /(^|\/)(\.mocks|__mocks__|tests?|fixtures)\/|\.(test|spec|mock)\./
const MAX_FILE = 2_000_000

export interface TypedContent {
  file: string
  text: string
}

const ENTITIES: Record<string, string> = {
  apos: "'",
  rsquo: "'",
  lsquo: "'",
  quot: '"',
  amp: '&',
  nbsp: ' ',
}

/** Words only: no markup, entities, escapes, links, case or punctuation. */
const plain = (text: string): string =>
  text
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, digits) => String.fromCodePoint(Number(digits)))
    .replace(/&([a-z]+);/gi, (all, name) => ENTITIES[name.toLowerCase()] ?? ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\\[nrt]/g, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const windows = (words: string[]): string[] => {
  const out: string[] = []
  for (let i = 0; i + WORDS <= words.length; i++)
    out.push(words.slice(i, i + WORDS).join(' '))
  return out
}

const readBlocks = (
  file: string
): { text?: unknown; markdown?: unknown; items?: unknown }[] => {
  try {
    const { blocks } = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(blocks) ? blocks : []
  } catch {
    return []
  }
}

/** Every run of 12 words in the sentence-long text the captured pages hold. */
export function capturedSentences(top: string): Set<string> {
  const references = join(top, REFERENCES_DIR)
  const found = new Set<string>()
  if (!existsSync(references)) return found
  for (const reference of readdirSync(references)) {
    const dir = join(references, reference)
    const pages = join(dir, 'content', 'pages')
    if (!existsSync(pages) || !isWebsiteReference(dir)) continue
    for (const name of readdirSync(pages).filter((n) => n.endsWith('.json')))
      for (const block of readBlocks(join(pages, name)))
        for (const text of [
          block.text,
          block.markdown,
          ...(Array.isArray(block.items) ? block.items : []),
        ]) {
          if (typeof text !== 'string') continue
          const run = plain(text)
          if (run.length >= SENTENCE)
            for (const window of windows(run.split(' '))) found.add(window)
        }
  }
  return found
}

/** The tracked files of the app that hold captured text, one hit each. */
export async function typedContent(
  top: string,
  git: Git
): Promise<TypedContent[]> {
  const sentences = capturedSentences(top)
  if (!sentences.size) return []
  const files = (
    await git(['-C', top, 'ls-files', '-z', '--', 'apps', 'packages', 'db'])
  )
    .split('\0')
    .filter((file) => SOURCE.test(file) && !FIXTURE.test(file))
  const hits: TypedContent[] = []
  for (const file of files) {
    const path = join(top, file)
    if (!existsSync(path) || statSync(path).size > MAX_FILE) continue
    const text = windows(plain(readFileSync(path, 'utf8')).split(' ')).find(
      (window) => sentences.has(window)
    )
    if (text) hits.push({ file, text })
  }
  return hits
}

export async function refuseTypedContent(
  cwd: string,
  git: Git,
  label: string
): Promise<void> {
  const top = (await git(['-C', cwd, 'rev-parse', '--show-toplevel'])).trim()
  if (!isCloneProject(top)) return
  const hits = await typedContent(top, git)
  if (!hits.length) return
  const named = hits
    .slice(0, 8)
    .map((hit) => `  ${hit.file}: "${hit.text}…"`)
    .join('\n')
  throw new CloudPreconditionError(
    `${label} is not done: ${hits.length} file(s) hold text of the original pages.\n${named}\nPage text is data: import it from ${REFERENCES_DIR}/<site>/content/ with a script, through the functions the owner area uses, and have the pages read the records. Remove the typed copy, then run done again.`
  )
}
