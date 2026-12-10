import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { z } from 'zod'
import { pikkuSessionlessFunc } from '#pikku/addon/function'
import { changesContext } from '../lib/context.js'
import { board, statuses } from '../lib/changes-board.js'
import { claimable } from '../lib/changes-next.js'
import { blockedIds } from '../lib/questions.js'
import { CloudPreconditionError } from '@pikku/cli/addon-support'
import { openKnowledgeGaps } from '../lib/knowledge-gaps.js'
import { planOnBranch } from '../lib/plan-gate.js'
import { takeBump, type PikkuBump } from '../lib/pikku-bump.js'
import { localStorePath } from '../lib/changes-local.js'
import { predictSkills } from '../lib/predict-skills.js'
import { chainLengths, runnable } from '../lib/change-order.js'
import {
  SPECIALISTS,
  nextSpecialist,
  specialistOf,
  priorityOrder,
} from '../lib/specialists.js'
import { knowledgeLine } from '@pikku/knowledge'
import {
  finishedChangesets,
  findBun,
  mergeChangeset,
  syncWithUpstream,
  type MergeOutcome,
} from '../lib/changeset-merge.js'
import { currentBranch, git, isAncestor } from '@pikku/cli/addon-support'
import { NextInput, NextOutput } from './next.schemas.js'
import { LIST_CHANGES_MAX } from '../lib/list-limit.js'
import { megabytes } from '../lib/changeset-worktree.js'
import { markFiling } from '../lib/filing-guard.js'

type Route = z.infer<typeof NextOutput>
type Harness = 'pi' | 'claude'

const idle = (reason: string): Route => ({
  agent: null,
  specialist: null,
  skill: null,
  refs: [],
  reason,
  context: null,
  merged: [],
})

export const next = pikkuSessionlessFunc({
  description:
    'Decide what should run next in this project, and print the agent, the skill it starts with and the work it is given. --exec launches it.',
  input: NextInput,
  output: NextOutput,
  func: async ({ config }, input) => {
    const home = await currentBranch()
    const root =
      config.rootDir ?? (await git(['rev-parse', '--show-toplevel'])).trim()
    let current = input.prompt ? intake(input.prompt) : await route(root, input)
    if (input.prompt) await markFiling(current.agent!)
    if (!input.exec) return current
    const merged = [...current.merged]
    for (;;) {
      if (!current.agent) return { ...current, merged }
      const code = await launch(
        input.exec,
        current,
        input.harnessArg ?? [],
        parallelLoop(!!input.parallel)
      )
      if (code !== 0)
        throw new CloudPreconditionError(
          `The ${current.agent} agent exited with ${code}.`
        )
      if ((await currentBranch()) !== home) await git(['switch', home])
      const after = await route(root, input)
      merged.push(...after.merged)
      if (!input.loop) return { ...current, merged }
      if (after.agent && after.context === current.context)
        return {
          ...idle(`The ${current.agent} agent left the same work untouched.`),
          merged,
        }
      current = after
    }
  },
})

/**
 * `--no-merge` holds merges (a loop whose main branch is red); `--merge-one` merges at most one
 * finished changeset a call (a merge lane that checks the main branch after each merge).
 */
export async function route(
  root: string,
  {
    parallel = false,
    push = false,
    merge = true,
    mergeOne = false,
  }: z.infer<typeof NextInput>
): Promise<Route> {
  const { rpc, projectId, storePath } = await changesContext(undefined)
  const merged: string[] = []
  // finished changesets stay unmerged; dependents of their changes wait
  // (with --parallel, until each change's commit is in HEAD)
  if (!merge)
    return { ...(await pick(root, rpc, projectId!, parallel)), merged }
  const now = Date.now()
  // With --parallel a builder may mark its changes done before it has ended;
  // its lease is live until it ends (the loop driving it releases it), and
  // its worktree is not merged out from under it.
  const finished = (
    await finishedChangesets(
      await rpc.invoke('listChanges', {
        projectId: projectId!,
        includeDone: true,
        pickupOnly: false,
      })
    )
  ).filter(
    ({ group }) =>
      !parallel ||
      !group.claimExpiresAt ||
      new Date(group.claimExpiresAt).getTime() <= now
  )
  if (finished.length) await syncWithUpstream()
  for (const changeset of finished) {
    const unplanned =
      (changeset.group as { needsPlan?: boolean }).needsPlan &&
      (await planOnBranch(changeset.branch, changeset.group.groupId))
    if (unplanned) return replan(changeset, unplanned, merged)
    const outcome = await mergeChangeset(changeset, {
      storePath,
      bun: await findBun(),
    })
    if (outcome.kind === 'conflict') return resolve(outcome, merged)
    merged.push(
      `${outcome.group.title} → ${outcome.into} @ ${outcome.commit.slice(0, 7)}${reclaimedLine(outcome)}`
    )
    if (mergeOne) break
  }
  if (merged.length && push) await git(['push'])
  return { ...(await pick(root, rpc, projectId!, parallel)), merged }
}

export async function pick(
  root: string,
  rpc: Awaited<ReturnType<typeof changesContext>>['rpc'],
  projectId: string,
  parallel: boolean
): Promise<Route> {
  const list = board(
    await rpc.invoke('listChanges', {
      projectId,
      status: statuses('ready', 'in_progress'),
      includeDone: false,
      pickupOnly: false,
      limit: LIST_CHANGES_MAX,
    })
  )
  const now = Date.now()
  const running = list.groups.filter(
    (g) => g.claimExpiresAt && new Date(g.claimExpiresAt).getTime() > now
  )
  if (running.length && !parallel)
    return idle(
      `A changeset is running: ${running.map((g) => g.title).join(', ')}`
    )
  const open = claimable(
    list,
    now,
    await blockedIds(rpc, list.changes as Array<{ changeId: string }>)
  )
  const everything = open.some(
    (c) => (c as { dependsOn?: string[] }).dependsOn?.length
  )
    ? await rpc.invoke('listChanges', {
        projectId,
        includeDone: true,
        pickupOnly: false,
        limit: LIST_CHANGES_MAX,
      })
    : { changes: [], groups: [] }
  const blockers = everything.changes
  const blockerGroups = everything.groups as Array<{
    groupId: string
    branch?: string
  }>
  const unblocked = runnable(
    open as Array<(typeof open)[number] & { dependsOn?: string[] }>,
    blockers,
    parallel ? await doneNotMerged(root, blockers, blockerGroups) : undefined
  )
  // Serial: one specialist at a time, in a fixed order. A loop that sets PIKKU_CHANGES_MIXED=1 under --parallel is offered every unblocked change, frontend first,
  // so a screen is never queued behind backend work it does not wait on.
  const mixed = parallel && process.env.PIKKU_CHANGES_MIXED === '1'
  const ordered = mixed
    ? priorityOrder(
        unblocked as Array<(typeof unblocked)[number] & { changeId: string }>,
        chainLengths(
          unblocked,
          blockers as Array<{
            changeId: string
            status: string
            dependsOn?: string[] | null
          }>
        )
      )
    : unblocked
  const specialist =
    mixed && ordered.length
      ? specialistOf(ordered[0]!)
      : nextSpecialist(unblocked)
  const ready = mixed
    ? ordered
    : unblocked.filter((c) => specialistOf(c) === specialist)
  if (open.length && !unblocked.length)
    return idle(
      'Every open change is waiting on another change or on an open question'
    )
  if (!ready.length) {
    if (running.length) return idle('Nothing to do')
    const bump = await takeBump(root, await localStorePath())
    if (bump) return upgrade(bump)
    const { gaps } = await openKnowledgeGaps(root, rpc, projectId)
    return gaps.length ? fileGaps(gaps) : idle('Nothing to do')
  }
  return {
    agent: 'changes',
    skill: 'pikku-changes',
    specialist,
    refs: predictSkills(
      ready.flatMap((c) => [c.title, c.body]),
      list.groups as Array<{
        creates?: string[]
        alters?: string[]
        needsPlan?: boolean
      }>
    ),
    reason: `${ready.length} open change(s)`,
    merged: [],
    context: [
      `# Open changes for the ${specialist} specialist`,
      '',
      specialistScope(specialist!, parallelLoop(parallel)),
      '',
      ...ready.flatMap((c) => [
        `## #${c.shortId} ${c.title}`,
        ...(c.body ? ['', c.body] : []),
        '',
      ]),
      ...(running.length
        ? ['# Already running', '', ...running.map(describe), '']
        : []),
      running.length || parallel ? WORKING_ALONGSIDE : WORKING_THEM,
    ].join('\n'),
  }
}

/**
 * With --parallel a change marked done keeps its lease until its builder
 * exits, and is merged on a later fill. Until its commit is in HEAD (the
 * branch a new worktree is cut from) a change that depends on it waits.
 */
/** A parallel loop: `next --parallel`, or the loop's PIKKU_CHANGES_PARALLEL=1. */
const parallelLoop = (
  parallel: boolean,
  env: NodeJS.ProcessEnv = process.env
): boolean => parallel || env.PIKKU_CHANGES_PARALLEL === '1'

export async function doneNotMerged(
  root: string,
  changes: Array<{
    changeId: string
    status: string
    headCommit?: unknown
    groupId?: string | null
  }>,
  groups: Array<{ groupId: string; branch?: string }> = []
): Promise<Set<string>> {
  const unmerged = new Set<string>()
  for (const change of changes) {
    const sha = typeof change.headCommit === 'string' ? change.headCommit : ''
    if (change.status !== 'done' || !sha) continue
    const merged = await isAncestor(sha, 'HEAD', root).catch(() => true)
    // done from the wrong checkout records a sha already in HEAD; the work is
    // there only once the changeset's own branch is (a merged branch is deleted)
    const branch = groups.find((g) => g.groupId === change.groupId)?.branch
    const branchIn = branch
      ? await isAncestor(branch, 'HEAD', root).catch(() => true)
      : true
    if (!merged || !branchIn) unmerged.add(change.changeId)
  }
  return unmerged
}

const reclaimedLine = (
  outcome: Extract<MergeOutcome, { kind: 'merged' }>
): string =>
  outcome.cleanupError
    ? `, worktree ${outcome.removedWorktree} not removed: ${outcome.cleanupError}`
    : outcome.removedWorktree
      ? `, worktree removed (${megabytes(outcome.freedBytes)} freed)${outcome.branchDeleted ? `, ${outcome.branch} deleted` : ''}`
      : ''

const resolve = (
  outcome: Extract<MergeOutcome, { kind: 'conflict' }>,
  merged: string[]
): Route => ({
  agent: 'changes',
  skill: 'pikku-changes',
  refs: [],
  reason: `“${outcome.group.title}” conflicts with ${outcome.into}`,
  merged,
  context: `# Merge conflict

“${outcome.group.title}” (${outcome.branch}) conflicts with ${outcome.into} in:

${outcome.files.map((f) => `- ${f}`).join('\n')}

${outcome.worktree ? `Work in ${outcome.worktree}.` : `Switch to ${outcome.branch}.`} Merge ${outcome.into} into ${outcome.branch}, resolve each conflict so both sides still do what they were for, run the tests, commit the merge and stop. Do not merge ${outcome.branch} into ${outcome.into}; pikku changes next does that.
`,
})

const upgrade = ({ from, to }: PikkuBump): Route => ({
  agent: 'upgrade',
  skill: 'pikku-changes',
  refs: ['pikku-concepts'],
  reason: `pikku went from ${from} to ${to}`,
  merged: [],
  context: `# pikku ${from} → ${to}

Read the CHANGELOG.md of each @pikku package in node_modules for the entries after ${from}, run \`pikku all\` and the typecheck, and file what this project has to change to keep up as changes: \`pikku changes file --title "<one line>" --body "<what has to change and why, citing the changelog entry>"\`, one commit's worth each. A breaking change that makes the project fail to build or typecheck comes first. File them and stop; another agent builds them. If nothing needs changing, file nothing.
`,
})

const fileGaps = (
  gaps: Awaited<ReturnType<typeof openKnowledgeGaps>>['gaps']
): Route => ({
  agent: 'knowledge',
  skill: 'pikku-knowledge',
  refs: ['pikku-changes'],
  reason: `${gaps.length} note(s) no change builds yet`,
  merged: [],
  context: `# Knowledge no change builds yet

${gaps
  .map((g) =>
    [
      `- ${g.note} (${g.state}) — \`${knowledgeLine(g)}\``,
      ...g.leftBehind.map((d) => `  - left behind: ${d.item} — ${d.why}`),
      ...g.missing.map(
        (item) => `  - built by ${g.by.join(', ')}, gone now: ${item}`
      ),
    ].join('\n')
  )
  .join('\n')}

# Filing them

Read each note and file what it asks for as changes: \`pikku changes file --title "<one line>" --body "<what the person sees when it is done>"\`, one commit's worth each, in the app's own words. End the body of every change that builds a note with that note's \`Knowledge:\` line above, exactly, so it is not filed again. A note that is only partly built gets changes for what it left behind.

\`removed\` and \`deleted\` run the other way: the code and the knowledge disagree about something that was built. \`removed\` means code a merged changeset built for the note is gone; \`deleted\` means the note is gone and its code is not. Read \`git log\` for who removed it and why. If it was removed on purpose, bring the knowledge into line — edit or delete the note, or for \`deleted\` file a change that removes the code — and commit that. If it looks accidental, file a change that restores it. If you cannot tell, file the change and \`pikku changes ask\` on it which way. Every change filed for a gap still ends with its \`Knowledge:\` line. File them and stop; another agent builds them.
`,
})

const replan = (
  {
    group,
    branch,
  }: { group: { title: string; groupId: string }; branch: string },
  why: string,
  merged: string[]
): Route => ({
  agent: 'changes',
  skill: 'pikku-changes',
  refs: ['pikku-architect'],
  reason: `“${group.title}” has no usable plan`,
  merged,
  context: `# Plan before merge

“${group.title}” (${branch}) is done but cannot merge: ${why}

Switch to ${branch}, write its plan with the pikku-architect skill and \`pikku knowledge plan set ${group.groupId} <file>\`, build whatever \`pikku knowledge plan progress ${group.groupId}\` says is missing, commit and stop. pikku changes next merges it.
`,
})

export const intake = (prompt: string): Route => ({
  agent: 'intake',
  skill: 'pikku-changes',
  refs: ['pikku-knowledge'],
  reason: 'A request for an existing project',
  merged: [],
  context: `# The request

${prompt}

# Turning it into changes

Read the knowledge base for what the app already is, then file the whole request in one call: write the plan as a JSON file at artifacts/plan.json and run \`pikku changes file --plan artifacts/plan.json\` (or \`--plan -\` with the JSON on stdin).

\`\`\`json
[{ "ref": "data", "title": "<one line>", "body": "<what is built>. Done when you can <what the person sees>.", "specialist": "build", "dependsOn": [] }]
\`\`\`

The first change is the data change, and every other change depends on it. When the plan has screens, the first change's body lists the functions they call (name, input, output) declared \`mock: true\`. Each change is one commit's worth, in the app's own words; \`specialist\` is one of ${SPECIALISTS.join(', ')}. Where the request leaves something open, write "Decision: ..." in the body; do not ask, except the one question the site study asks about a site's own sub-domains or sibling apps and the payments it takes, before it files. The command names every problem in a plan it refuses: fix them and run it again. When it says filing is complete, stop; another agent builds them.
`,
})

/**
 * A builder of a parallel loop (PIKKU_CHANGES_PARALLEL=1) files to the
 * backlog (see `builderFilesToBacklog`); a serial one files ready, and the
 * next agent builds it. The text says which.
 */
export const specialistScope = (
  specialist: string,
  parallel: boolean
): string =>
  `You are the ${specialist} specialist and these changes are tagged for you. Stay inside your scope. When a change needs something that is another specialist's work, do not do it: file it for that specialist with \`pikku changes file --specialist <name> --depends-on <this change> --title "<one line>"\` and carry on with the rest.${parallel ? ' Alongside other builders it goes to the backlog, where a person makes it ready; it is not built in this run, so finish what you can of your change without it.' : ' It is filed ready and built by the next agent after yours.'}`

const WORKING_THEM = `These are every open change. Group them into changesets as the pikku-changes skill's Changesets section says, then claim one, build it, mark its changes done and stop. pikku changes next merges it, and the next changeset gets a fresh agent.
`

const WORKING_ALONGSIDE = `Other agents work changesets at the same time as you. Claim one changeset with --worktree and build it in the checkout that prints; declare the tables it creates, alters and reads, and if the claim is refused because of a running changeset, claim one that does not clash or stop. When its changes are done, stop; pikku changes next merges it, and the next changeset gets a fresh agent.
`

const describe = (g: {
  title: string
  creates?: string[]
  alters?: string[]
  reads?: string[]
}): string => {
  const touches = (['creates', 'alters', 'reads'] as const)
    .filter((k) => g[k]?.length)
    .map((k) => `${k} ${g[k]!.join(', ')}`)
  return `- ${g.title}${touches.length ? ` — ${touches.join('; ')}` : ''}`
}

const SKILL_DIRS: Record<Harness, string> = {
  pi: '.pi/skills',
  claude: '.claude/skills',
}

/**
 * The role skill goes into the system prompt so the agent starts already
 * holding it; the predicted references are named up front and the rest of the
 * catalog stays discoverable.
 */
async function launch(
  harness: Harness,
  current: Route,
  extra: string[],
  parallel = false
): Promise<number> {
  const skill = join(SKILL_DIRS[harness], current.skill!, 'SKILL.md')
  if (!existsSync(skill))
    throw new CloudPreconditionError(
      `${skill} is missing. Run \`pikku skills install --core --agent ${harness}\` first.`
    )
  const work = join(await mkdtemp(join(tmpdir(), 'pikku-next-')), 'work.md')
  const refs = current.refs.length
    ? `\n\nRead these skills before you start: ${current.refs.join(', ')}.\n`
    : ''
  await writeFile(work, current.context + refs)
  const message = `You are the ${current.agent} agent for this project. Your work is in ${work}.`
  const args =
    harness === 'pi'
      ? ['--append-system-prompt', skill, ...extra, `@${work}`, message]
      : [
          '--append-system-prompt',
          await readFile(skill, 'utf8'),
          ...extra,
          message,
        ]
  return new Promise((resolve, reject) => {
    // Builders get past the intake marker `next --prompt` leaves; the intake
    // agent itself never inherits the pass.
    const { PIKKU_CHANGES_BUILDER: _, ...env } = process.env
    const child = spawn(harness, args, {
      stdio: 'inherit',
      env:
        current.agent === 'intake'
          ? env
          : {
              ...env,
              PIKKU_CHANGES_BUILDER: '1',
              ...(parallel ? { PIKKU_CHANGES_PARALLEL: '1' } : {}),
            },
    })
    child.on('error', reject)
    child.on('exit', (code) => resolve(code ?? 1))
  })
}

export const renderNext = (_s: unknown, result: Route): void => {
  for (const line of result.merged) console.log(`Merged ${line}`)
  if (!result.agent) {
    console.log(result.reason)
    return
  }
  console.log(`${result.agent} agent, skill ${result.skill} — ${result.reason}`)
  console.log(result.context)
}
