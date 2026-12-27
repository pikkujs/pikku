import { z } from 'zod'
import { pikkuSessionlessFunc } from '#pikku/addon/function'
import { age, changeRef, changesContext, clockTime } from '../lib/changes.js'
import {
  dim,
  keyValue,
  safe,
  safeBlock,
  statusColor,
} from '@pikku/cli/addon-support'
import type { GetChangeOutput, Question } from '../lib/types.js'
import { questionsOfChange } from '../lib/question-commands.js'

export const ChangesShowInput = z.object({
  apiUrl: z.string().optional(),
  changeId: z.string(),
})

export const ChangesShowOutput = z.object({
  change: z.any(),
  thread: z.any(),
  stageUrl: z.string().nullable(),
  /** The questions this change waits on; none from a backend without questions. */
  questions: z.array(z.any()).optional(),
})

export const ChangesShow = pikkuSessionlessFunc({
  description: 'Read one change with its thread and its circled elements.',
  input: ChangesShowInput,
  output: ChangesShowOutput,
  func: async (_services, input) => {
    const { rpc, projectId } = await changesContext(input.apiUrl)
    const ref = changeRef(projectId, input.changeId)
    const found = await rpc.invoke('getChange', ref)
    return { ...found, questions: await questionsOfChange(rpc, found.change) }
  },
})

type Change = GetChangeOutput['change']
type Message = GetChangeOutput['thread'][number]

export const renderChangesShow = (
  _s: unknown,
  {
    change,
    thread,
    stageUrl,
    questions = [],
  }: {
    change: Change
    thread: Message[]
    stageUrl: string | null
    questions?: Question[]
  }
): void => {
  console.log(`#${safe(change.shortId)}  ${safe(change.title)}`)
  console.log(
    `${statusColor(change.status)}${change.heldUntil ? dim(` (claimable at ${clockTime(change.heldUntil)})`) : change.held ? dim(' (held)') : ''}  ${dim(safe(change.changeId))}`
  )
  if (change.body) {
    console.log('')
    console.log(safeBlock(change.body))
  }

  const rows: [string, string][] = []
  if (change.route)
    rows.push([
      'route',
      `${safe(change.route)}${stageUrl ? dim(`  (${safe(stageUrl)})`) : ''}`,
    ])
  if (change.gitSha) rows.push(['filed at', safe(change.gitSha)])
  if (change.viewport)
    rows.push([
      'viewport',
      `${change.viewport.width}×${change.viewport.height}`,
    ])
  if (change.screenshotUrl)
    rows.push(['screenshot', safe(change.screenshotUrl)])

  let anchored = false
  for (const element of change.capture?.elements ?? []) {
    const asOf = change.gitSha ? ` as of ${safe(change.gitSha)}` : ''
    const addresses = [
      element.sourceAnchor ? `${safe(element.sourceAnchor)}${asOf}` : null,
      element.testId ? `testid ${safe(element.testId)}` : null,
      element.cssPath ? safe(element.cssPath) : null,
    ].filter((address): address is string => !!address)
    if (!addresses.length) continue
    anchored ||= !!element.sourceAnchor
    rows.push([
      'circled',
      `${addresses[0]}${element.text ? dim(`  “${safe(element.text)}”`) : ''}`,
    ])
    for (const fallback of addresses.slice(1)) rows.push(['', dim(fallback)])
  }
  if (rows.length) {
    console.log('')
    console.log(keyValue(rows))
  }
  if (anchored && change.gitSha) {
    console.log(
      dim(
        `The anchored line is where it was at ${safe(change.gitSha)} — find today's equivalent.`
      )
    )
  }

  if (questions.length) {
    console.log('')
    console.log('Questions')
    for (const q of questions)
      console.log(
        `  ${safe(q.id)}  ${safe(q.text)}\n    ${
          q.answer
            ? `answer: ${safe(q.answer)}`
            : q.recommended
              ? `open, recommended: ${safe(q.recommended)}`
              : 'open, no recommended answer: this change cannot be built yet'
        }`
      )
  }

  for (const message of thread) {
    console.log('')
    console.log(
      `${safe(message.authorName ?? message.authorKind)} ${dim(`· ${age(message.createdAt)} ago`)}`
    )
    console.log(`  ${safeBlock(message.body)}`)
    for (const attachment of message.attachments) {
      console.log(
        `  ${dim(`[${safe(attachment.kind)}]`)} ${safe(attachment.label)}${attachment.url ? dim(`  ${safe(attachment.url)}`) : ''}`
      )
    }
    if (message.chosenOption)
      console.log(`  picked: ${safe(message.chosenOption)}`)
  }
}
