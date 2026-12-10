import { z } from 'zod'
import { pikkuSessionlessFunc } from '#pikku/addon/function'
import { changesContext } from '../lib/changes.js'
import { dim, safe } from '@pikku/cli/addon-support'
import {
  addQuestion,
  listQuestions,
  refuseAnswer,
} from '../lib/question-commands.js'
import type { Question } from '../lib/types.js'

export const ChangesQuestionAddInput = z.object({
  apiUrl: z.string().optional(),
  text: z.string(),
  id: z.string().optional(),
  recommended: z.string().optional(),
  option: z.array(z.string()).max(6).optional(),
  waitsOn: z.array(z.string()).optional(),
})

export const ChangesQuestionAddOutput = z.object({
  question: z.any().optional(),
  open: z.array(z.any()),
  notedOn: z.array(z.string()).optional(),
})

export const ChangesQuestionAdd = pikkuSessionlessFunc({
  description: 'Ask a question only the site owner can answer.',
  input: ChangesQuestionAddInput,
  output: ChangesQuestionAddOutput,
  func: async (_services, input) => {
    const { rpc, projectId } = await changesContext(input.apiUrl)
    return await addQuestion(rpc, projectId, input)
  },
})

export const ChangesQuestionListInput = z.object({
  apiUrl: z.string().optional(),
  status: z.enum(['open', 'answered', 'all']).optional(),
  changeId: z.string().optional(),
})

export const ChangesQuestionListOutput = z.object({
  questions: z.array(z.any()),
})

export const ChangesQuestionList = pikkuSessionlessFunc({
  description: 'List the project’s questions.',
  input: ChangesQuestionListInput,
  output: ChangesQuestionListOutput,
  func: async (_services, input) => {
    const { rpc, projectId } = await changesContext(input.apiUrl)
    return await listQuestions(rpc, projectId, input)
  },
})

export const ChangesQuestionAnswerInput = z.object({
  apiUrl: z.string().optional(),
  id: z.string().optional(),
})

export const ChangesQuestionAnswerOutput = z.object({})

export const ChangesQuestionAnswer = pikkuSessionlessFunc({
  description: 'Answers come from a person in Studio.',
  input: ChangesQuestionAnswerInput,
  output: ChangesQuestionAnswerOutput,
  func: async () => refuseAnswer(),
})

const optionsLine = (q: Question): string =>
  q.options?.length ? `  options: ${q.options.map(safe).join(' · ')}` : ''

export const renderQuestionLine = (q: Question): string[] => [
  `${safe(q.id)}  ${q.answer ? 'answered' : 'open'}  ${safe(q.text)}`,
  ...(q.answer ? [`  answer: ${safe(q.answer)}`] : []),
  ...(!q.answer && q.recommended
    ? [`  recommended: ${safe(q.recommended)}`]
    : []),
  ...(optionsLine(q) ? [dim(optionsLine(q))] : []),
]

export const renderChangesQuestionAdd = (
  _s: unknown,
  out: z.infer<typeof ChangesQuestionAddOutput>
): void => {
  if (out.notedOn) {
    console.log(
      `This project keeps no project-level questions; noted as an "Open question:" on ${out.notedOn.map((c) => safe(c)).join(', ')}.`
    )
    return
  }
  console.log('Asked.')
  for (const line of renderQuestionLine(out.question as Question))
    console.log(line)
  const others = out.open.filter(
    (q: Question) => q.id !== (out.question as Question).id
  )
  if (others.length) {
    console.log(dim('Other open questions — is this one among them?'))
    for (const q of others) console.log(dim(`  ${safe(q.id)}  ${safe(q.text)}`))
  }
}

export const renderChangesQuestionList = (
  _s: unknown,
  { questions }: z.infer<typeof ChangesQuestionListOutput>
): void => {
  if (!questions.length) {
    console.log(dim('No questions.'))
    return
  }
  for (const q of questions)
    for (const line of renderQuestionLine(q)) console.log(line)
}

export const renderChangesQuestionAnswer = (): void => {}
