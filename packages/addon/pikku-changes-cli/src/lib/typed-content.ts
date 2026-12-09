import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { CloudPreconditionError } from '@pikku/cli/addon-support'
import { isCloneProject, REFERENCES_DIR } from './page-reference.js'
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
const SOURCE = /\.(tsx?|jsx?|json|sql|md|html|ya?ml)$/
/** Fixtures and tests may quote the site: neither is what the app shows. */
const FIXTURE =
  /(^|\/)(\.mocks|__mocks__|tests?|fixtures)\/|\.(test|spec|mock)\./
const MAX_FILE = 2_000_000

export interface TypedContent {
  file: string
  text: string
}

const plain = (text: string): string =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\\[nrt]/g, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** The openings of every sentence-long run of text the captured pages hold. */
export function capturedSentences(top: string): string[] {
  const references = join(top, REFERENCES_DIR)
  if (!existsSync(references)) return []
  const found = new Set<string>()
  for (const reference of readdirSync(references)) {
    const pages = join(references, reference, 'content', 'pages')
    if (!existsSync(pages)) continue
    for (const name of readdirSync(pages).filter((n) => n.endsWith('.json'))) {
      const { blocks = [] } = JSON.parse(
        readFileSync(join(pages, name), 'utf8')
      ) as { blocks?: { text?: string; markdown?: string; items?: string[] }[] }
      for (const block of blocks)
        for (const text of [
          block.text,
          block.markdown,
          ...(block.items ?? []),
        ]) {
          const run = plain(text ?? '')
          if (run.length >= SENTENCE) found.add(run.slice(0, SENTENCE))
        }
    }
  }
  return [...found]
}

/** The committed files of the app that hold a captured sentence, one hit each. */
export async function typedContent(
  top: string,
  git: Git
): Promise<TypedContent[]> {
  const sentences = capturedSentences(top)
  if (!sentences.length) return []
  const files = (
    await git(['-C', top, 'ls-files', '-z', '--', 'apps', 'packages', 'db'])
  )
    .split('\0')
    .filter((file) => SOURCE.test(file) && !FIXTURE.test(file))
  const hits: TypedContent[] = []
  for (const file of files) {
    const path = join(top, file)
    if (!existsSync(path) || statSync(path).size > MAX_FILE) continue
    const source = plain(readFileSync(path, 'utf8'))
    const text = sentences.find((sentence) => source.includes(sentence))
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
    `${label} is not done: ${hits.length} file(s) hold text of the original pages.\n${named}\nPage text is data: import it from ${REFERENCES_DIR}/<site>/content/ with a script, through the functions the owner area uses, and have the pages read the records. Remove the typed copy, commit, then run done again.`
  )
}
