import { CloudPreconditionError } from '@pikku/cli/addon-support'
import { changeRef, idList, nonBlank } from './changes.js'
import type { ChangesRPC } from './changes-local.js'
import { questionsOrNone, unsupported } from './questions.js'
import type { AskQuestionOutput, Question } from './types.js'

export type QuestionAdd = {
  text: string
  id?: string
  recommended?: string
  option?: string[]
  waitsOn?: string[]
}

export type QuestionAdded = Partial<AskQuestionOutput> & {
  open: Question[]
  /** Set when the backend has no project questions and the text went onto these changes' threads instead. */
  notedOn?: string[]
}

const openLine = (text: string, recommended?: string): string =>
  `Open question: ${text}${recommended ? ` (recommended: ${recommended})` : ''}`

/**
 * Files a project-level question. Against a backend without the question
 * methods it falls back to what was done before questions existed: an
 * "Open question: ..." line, posted on the thread of each change named with
 * --waits-on (a thread is the one place any backend lets us append text).
 */
export async function addQuestion(
  rpc: ChangesRPC,
  projectId: string | null,
  input: QuestionAdd
): Promise<QuestionAdded> {
  const text = nonBlank(input.text, 'Ask something — the question is empty.')
  const recommended = input.recommended?.trim()
  const waitsOn = idList(input.waitsOn)
  try {
    return await rpc.invoke('askQuestion', {
      text,
      ...(input.id ? { id: input.id } : {}),
      ...(recommended ? { recommended } : {}),
      ...(input.option?.length
        ? {
            options: input.option.map((o) =>
              nonBlank(o, 'An --option is empty.')
            ),
          }
        : {}),
      ...(waitsOn ? { waitsOn } : {}),
    })
  } catch (error) {
    if (!unsupported(error)) throw error
  }
  if (!waitsOn)
    throw new CloudPreconditionError(
      'This project keeps no project-level questions. Name the change it is about with --waits-on <change> and the question goes on that change as an "Open question:" line.'
    )
  for (const ref of waitsOn)
    await rpc.invoke('replyToChange', {
      ...changeRef(projectId, ref),
      body: openLine(text, recommended),
      authorName: 'pikku-cli',
    })
  return { open: [], notedOn: waitsOn }
}

export async function listQuestions(
  rpc: ChangesRPC,
  projectId: string | null,
  input: { status?: 'open' | 'answered' | 'all'; changeId?: string }
): Promise<{ questions: Question[] }> {
  return {
    questions: await questionsOrNone(rpc, {
      status: input.status ?? 'open',
      ...(input.changeId
        ? { changeId: changeRef(projectId, input.changeId).changeId }
        : {}),
    }),
  }
}

/**
 * Only a person answers a question, and Studio does it by calling the
 * `answerQuestion` RPC directly with a person session. The CLI is run by
 * agents, so it takes no answer and no `--person`: it only says so.
 */
export const ANSWER_REFUSAL =
  'Answers come from a person in Studio. Ask the question with `pikku changes question add` (with a --recommended answer) and carry on; the person answers it there.'

export function refuseAnswer(): never {
  throw new CloudPreconditionError(ANSWER_REFUSAL)
}

/** The questions a change waits on, for `show`: none when it waits on none or the backend has no questions. */
export async function questionsOfChange(
  rpc: ChangesRPC,
  change: { changeId: string; waitsOn?: string[] | null }
): Promise<Question[]> {
  if (!change.waitsOn?.length) return []
  return questionsOrNone(rpc, { changeId: change.changeId, status: 'all' })
}
