import assert from 'node:assert'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { describe, test } from 'node:test'
import { parse } from 'yaml'
import {
  SKILL_FILES,
  SKILL_SNIPPETS,
  expandSkillMarkdown,
  listSkillFiles,
  listSkillNames,
  skillsDir,
  snippetRegionsIn,
} from '../src/index.js'

assert.ok(skillsDir, 'expected a skills/ directory beside this package')
const root = skillsDir

const KNOWN_INSTALL_GROUPS = new Set(['core', 'client'])

/**
 * Pikku Studio Cloud is one deployment target among several, so the OSS corpus
 * ships no Cloud skills and has no `cloud` install group. These were moved out
 * and must not migrate back in.
 */
const REMOVED_CLOUD_SKILLS = [
  'pikku-admin-to-cloud',
  'pikku-blueprint-to-cloud',
  'pikku-cloud',
]
const SUBDIRS = ['references', 'scripts', 'example', 'assets']

/**
 * TypeScript fences in the corpus that are not `snippet:`-backed. This number
 * is a ratchet, not a target: every conversion lowers it, no PR raises it.
 */
const UNBACKED_TS_FENCES = 77

type Frontmatter = {
  name?: unknown
  description?: unknown
  installGroups?: unknown
}

type Skill = {
  name: string
  dir: string
  /** Parsed frontmatter, or null when absent/unparseable. */
  frontmatter: Frontmatter | null
  /** Why parsing failed, for a useful assertion message. */
  parseError: string | null
  body: string
}

async function readSkills(): Promise<Skill[]> {
  const skills: Skill[] = []
  for (const name of await listSkillNames()) {
    const dir = join(root, name)
    const skillPath = join(dir, 'SKILL.md')
    if (!existsSync(skillPath)) {
      skills.push({
        name,
        dir,
        frontmatter: null,
        parseError: 'SKILL.md not found',
        body: '',
      })
      continue
    }
    const content = await readFile(skillPath, 'utf-8')
    const match = content.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
    if (!match) {
      skills.push({
        name,
        dir,
        frontmatter: null,
        parseError: 'no --- frontmatter block',
        body: content,
      })
      continue
    }

    let frontmatter: Frontmatter | null = null
    let parseError: string | null = null
    try {
      const parsed: unknown = parse(match[1]!)
      if (
        parsed === null ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed)
      ) {
        parseError = `expected a mapping, got ${Array.isArray(parsed) ? 'a list' : typeof parsed}`
      } else {
        frontmatter = parsed as Frontmatter
      }
    } catch (e) {
      parseError = (e as Error).message.split('\n')[0]!
    }
    skills.push({ name, dir, frontmatter, parseError, body: match[2]! })
  }
  return skills
}

function installGroupsOf(skill: Skill): string[] {
  const raw = skill.frontmatter?.installGroups
  if (raw === undefined || raw === null) return []
  return (Array.isArray(raw) ? raw : [raw]).map((g) => String(g).trim())
}

/**
 * Collect backticked relative paths that point at a skill's own subdirectories
 * (references/, scripts/, example/, assets/). Scoped to those prefixes so prose
 * mentioning e.g. `src/` or a bare filename does not register as a false hit.
 */
function referencedPaths(text: string): string[] {
  const found = new Set<string>()
  const backticked = text.matchAll(/`([^`\n]+)`/g)
  for (const [, raw] of backticked) {
    const token = raw!.trim().replace(/^\.\//, '')
    if (SUBDIRS.some((sub) => token === sub || token.startsWith(`${sub}/`))) {
      found.add(token)
    }
  }
  const inlined = text.matchAll(
    new RegExp(
      `(?:<skill-dir>|skills)/[\\w.-]+/((?:${SUBDIRS.join('|')})/[\\w./-]+)`,
      'g'
    )
  )
  for (const [, path] of inlined) {
    found.add(path!)
  }
  return [...found]
}

async function everySkillFile(): Promise<string[]> {
  const files = await Promise.all((await listSkillNames()).map(listSkillFiles))
  return files.flat()
}

describe('bundled skills corpus', () => {
  test('every skill directory has a SKILL.md', async () => {
    const skills = await readSkills()
    assert.ok(skills.length > 0, 'expected bundled skills to exist')
    for (const skill of skills) {
      assert.ok(
        existsSync(join(skill.dir, 'SKILL.md')),
        `${skill.name}: missing SKILL.md`
      )
    }
  })

  test("every skill parses under the agent runtime's YAML parser", async () => {
    for (const skill of await readSkills()) {
      // pi.dev parses SKILL.md frontmatter with this same `yaml` package, then
      // silently drops the skill on a parse error (a warning diagnostic, and
      // `skill: null`). A lenient parser (js-yaml) accepts frontmatter this one
      // rejects, so the corpus must be validated with the strict one or broken
      // skills ship invisibly.
      assert.equal(
        skill.parseError,
        null,
        `${skill.name}: frontmatter did not parse — ${skill.parseError}. ` +
          `pi.dev would silently drop this skill.`
      )
      const description = skill.frontmatter?.description
      assert.ok(
        typeof description === 'string' && description.length > 20,
        `${skill.name}: description missing or too short to route on`
      )
      assert.ok(
        typeof description === 'string' && description.length <= 1024,
        `${skill.name}: description exceeds pi's 1024-char limit`
      )
    }
  })

  test('frontmatter name matches the directory name', async () => {
    for (const skill of await readSkills()) {
      assert.equal(
        skill.frontmatter?.name,
        skill.name,
        `${skill.name}: frontmatter name must match its directory`
      )
    }
  })

  test('skill names are unique', async () => {
    const names = (await readSkills()).map((s) => s.name)
    assert.deepEqual(
      names.filter((n, i) => names.indexOf(n) !== i),
      [],
      'duplicate skill names'
    )
  })

  test('installGroups only reference known groups', async () => {
    for (const skill of await readSkills()) {
      for (const group of installGroupsOf(skill)) {
        assert.ok(
          KNOWN_INSTALL_GROUPS.has(group),
          `${skill.name}: unknown installGroup "${group}" — it would never be installed by any flag`
        )
      }
    }
  })

  test('no Cloud skill or cloud install group ships in the corpus', async () => {
    const skills = await readSkills()
    const names = skills.map((skill) => skill.name)
    for (const removed of REMOVED_CLOUD_SKILLS) {
      assert.ok(!names.includes(removed), `${removed} must not ship in OSS`)
    }
    const tagged = skills
      .filter((skill) => installGroupsOf(skill).includes('cloud'))
      .map((skill) => skill.name)
    assert.deepEqual(tagged, [], 'no skill belongs to a cloud install group')
  })

  test('a pikku command is written one way', async () => {
    // Every reader gets the same text, whatever runs their shell, so a command is
    // plain `pikku` and pikku-concepts says once how to run it when it is not on
    // the PATH. An addon package builds with its own yarn scripts, so the two
    // addon skills keep theirs.
    const offenders: string[] = []
    for (const path of await everySkillFile()) {
      if (!path.endsWith('.md') || /^pikku-addon(-screens)?\//.test(path))
        continue
      const text = await readFile(join(root, ...path.split('/')), 'utf-8')
      for (const [i, line] of text.split('\n').entries())
        if (/\b(?:yarn|npx)(?: --no)? pikku\b/.test(line))
          offenders.push(`${path}:${i + 1}: ${line.trim()}`)
    }
    assert.deepEqual(offenders, [], 'write `pikku ...` instead')
  })

  test('the build skill does not require planning or bug reporting', async () => {
    // Building, planning (pikku-knowledge, pikku-architect, pikku-changes) and
    // reporting (pikku-report) are separate skills. An agent that only builds
    // follows pikku-build as it is written, so nothing in it may depend on them.
    const offenders: string[] = []
    for (const path of await listSkillFiles('pikku-build')) {
      const text = await readFile(join(root, ...path.split('/')), 'utf-8')
      for (const [i, line] of text.split('\n').entries())
        if (
          /pikku (?:bootstrap|knowledge|changes|report)\b|pikku-report|`knowledge\//.test(
            line
          )
        )
          offenders.push(`${path}:${i + 1}: ${line.trim()}`)
    }
    assert.deepEqual(offenders, [])
  })

  test('a link to a heading in the build skill resolves', async () => {
    const offenders: string[] = []
    for (const path of await listSkillFiles('pikku-build')) {
      if (!path.endsWith('.md')) continue
      const text = await readFile(join(root, ...path.split('/')), 'utf-8')
      const slugs = new Set(
        [...text.matchAll(/^#{1,6} (.+)$/gm)].map((m) =>
          m[1]!
            .trim()
            .toLowerCase()
            .replace(/[^\p{L}\p{N}\s_-]/gu, '')
            .replace(/\s/g, '-')
        )
      )
      for (const [, slug] of text.matchAll(/\]\(#([^)]+)\)/g))
        if (!slugs.has(slug!)) offenders.push(`${path}: #${slug}`)
    }
    assert.deepEqual(offenders, [])
  })

  test('no skill teaches a bare `cloud` command', async () => {
    // The corpus is the OSS one: a reader running these skills has the `pikku`
    // CLI and no `cloud` binary, so `cloud verify` is a command that does not
    // exist on their machine. Pikku Studio Cloud's own skills keep those; what
    // must not happen is one migrating back in.
    //
    // `pikku cloud <verb>` is the real OSS command and stays, as does
    // prose about the platform — only a bare `cloud ` + verb is a hit.
    const offenders: string[] = []
    for (const skill of await readSkills()) {
      const docs: Array<[string, string]> = [['SKILL.md', skill.body]]
      const refs = join(skill.dir, 'references')
      if (existsSync(refs))
        for (const entry of await readdir(refs, {
          recursive: true,
          withFileTypes: true,
        }))
          if (entry.isFile())
            docs.push([
              `references/${relative(refs, join(entry.parentPath, entry.name))}`,
              await readFile(join(entry.parentPath, entry.name), 'utf-8'),
            ])

      for (const [where, doc] of docs) {
        let inFence = false
        for (const [i, line] of doc.split('\n').entries()) {
          if (line.startsWith('```')) {
            inFence = !inFence
            continue
          }
          // A command an agent would copy: inside a fence, or backticked in
          // prose. A lowercase noun phrase ("the cloud plugin", "a cloud
          // dispatcher") is describing Pikku Studio Cloud, not telling anyone to run it.
          const commands = inFence
            ? [...line.matchAll(/(?<!pikku )(?<![\w/@-])cloud ([a-z][a-z-]+)/g)]
            : [...line.matchAll(/`(?<!pikku )cloud ([a-z][a-z-]+)[^`]*`/g)]
          for (const m of commands)
            offenders.push(`${skill.name}/${where}:${i + 1}: ${m[0]}`)
        }
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `the OSS corpus has no cloud binary — use the pikku equivalent:\n  ${offenders.join('\n  ')}`
    )
  })

  test('server startup examples belong in recipes, outside the skills', () => {
    const manual =
      /import[^\n]*pikku-bootstrap\.gen|new Pikku\w*Server\s*\(|await createSingletonServices\s*\(|enableExitOnSig|\b(?:appServer|server)\.(?:listen|start)\s*\(/
    const violations: string[] = []
    for (const [file, text] of Object.entries(SKILL_FILES)) {
      if (!file.endsWith('.md')) continue
      for (const [i, line] of text.split('\n').entries()) {
        if (manual.test(line)) violations.push(`${file}:${i + 1}`)
      }
    }
    assert.deepEqual(violations, [])
  })

  test('relative paths referenced in a skill resolve on disk', async () => {
    for (const skill of await readSkills()) {
      const docs = [skill.body]
      const readme = join(skill.dir, 'README.md')
      if (existsSync(readme)) docs.push(await readFile(readme, 'utf-8'))
      const ownAssets = existsSync(join(skill.dir, 'assets'))

      for (const doc of docs) {
        for (const path of referencedPaths(doc)) {
          // A project has an `assets/` too: it is the skill's when it ships one.
          if (path.startsWith('assets/') && !ownAssets) continue
          assert.ok(
            existsSync(join(skill.dir, path)),
            `${skill.name}: references "${path}" which does not exist`
          )
        }
      }
    }
  })

  test('every snippet a skill shows is an embedded region', async () => {
    const missing: string[] = []
    for (const name of await listSkillNames()) {
      for (const file of await listSkillFiles(name)) {
        if (!file.endsWith('.md')) continue
        const raw = await readFile(join(root, ...file.split('/')), 'utf-8')
        for (const region of snippetRegionsIn(raw)) {
          if (!(region in SKILL_SNIPPETS)) missing.push(`${file}: ${region}`)
        }
      }
    }
    assert.deepEqual(
      missing,
      [],
      `snippet fences name regions no compiled example defines — run \`bun run embed\` and add the region: ${missing.join(', ')}`
    )
  })

  test('TypeScript fences that are not snippet-backed do not grow', async () => {
    // A fence marked `snippet:<region>` is generated from compiled code and
    // cannot drift. A fence without one is a hand-copy waiting to rot, so the
    // count is pinned and only ever lowered — converting a block lowers it.
    const unbacked = async (): Promise<number> => {
      let count = 0
      for (const name of await listSkillNames()) {
        for (const file of await listSkillFiles(name)) {
          if (!file.endsWith('.md')) continue
          const lines = (
            await readFile(join(root, ...file.split('/')), 'utf-8')
          ).split('\n')
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i]!
            if (/^\s*```[^\s`]*\s+snippet:/.test(line)) {
              while (++i < lines.length && !/^\s*```\s*$/.test(lines[i]!));
              continue
            }
            const opening = line.match(/^\s*```(\S*)\s*$/)
            if (!opening) continue
            const lang = opening[1] ?? ''
            while (++i < lines.length && !/^\s*```\s*$/.test(lines[i]!));
            if (/^tsx?$/.test(lang)) count++
          }
        }
      }
      return count
    }

    const count = await unbacked()
    assert.ok(
      count <= UNBACKED_TS_FENCES,
      `unbacked TypeScript fences grew from ${UNBACKED_TS_FENCES} to ${count} — back the new block with a snippet: region, or convert an existing one and lower the pin`
    )
  })
})

describe('the embedded manifest', () => {
  /** Every file under skills/, as the POSIX-relative keys the manifest uses. */
  async function filesOnDisk(): Promise<string[]> {
    const out: string[] = []
    for (const name of await listSkillNames())
      out.push(...(await listSkillFiles(name)))
    const loose = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
    return [...out, ...loose].sort()
  }

  test('is in sync with skills/ on disk', async () => {
    // A stale manifest is invisible in every context except the one that matters:
    // the `bun --compile` binaries read it instead of the filesystem, so an edit
    // that was never embedded ships the old text to every Homebrew user.
    //
    // run-tests.sh re-embeds before the run, which is what lets a fresh clone run
    // at all — skills.gen.ts is gitignored. This still fires under --watch, where
    // a skill edited mid-session re-runs the tests but not the embed.
    assert.deepEqual(
      Object.keys(SKILL_FILES).sort(),
      await filesOnDisk(),
      'skills.gen.ts is out of date — run `bun run embed` in @pikku/skills'
    )
    for (const [path, contents] of Object.entries(SKILL_FILES)) {
      const raw = await readFile(join(root, ...path.split('/')), 'utf-8')
      assert.equal(
        contents,
        path.endsWith('.md')
          ? expandSkillMarkdown(raw, SKILL_SNIPPETS, path)
          : raw,
        `${path} differs from the embedded copy — run \`bun run embed\``
      )
    }
  })

  test('holds only text, which is what makes it lossless', async () => {
    // The manifest stores strings, so a binary asset would be silently corrupted
    // on its way into the CLI binary. Keep assets out, or teach embed.mjs base64.
    for (const [path, contents] of Object.entries(SKILL_FILES)) {
      assert.ok(
        !contents.includes('\u0000'),
        `${path} looks binary — the manifest only round-trips text`
      )
    }
  })
})
