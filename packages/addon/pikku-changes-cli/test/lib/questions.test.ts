import { describe, test } from 'node:test'
import assert from 'node:assert'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  localChangesRPC,
  type ChangesRPC,
} from '../../src/lib/changes-local.js'
import {
  blockedChangeIds,
  blocks,
  blockedIds,
  nearDuplicate,
  slugOf,
  unsupported,
} from '../../src/lib/questions.js'
import { claimable } from '../../src/lib/changes-next.js'
import { board } from '../../src/lib/changes-board.js'
import { validatePlan } from '../../src/lib/change-plan.js'
import {
  ANSWER_REFUSAL,
  addQuestion,
  listQuestions,
  questionsOfChange,
  refuseAnswer,
} from '../../src/lib/question-commands.js'

const tempStore = async () =>
  join(await mkdtemp(join(tmpdir(), 'questions-')), 'q.json')
const fresh = async () => {
  const path = await tempStore()
  return { path, rpc: localChangesRPC(path) }
}
const person = 'person:Ada'
const file = (rpc: ChangesRPC, title: string, extra: object = {}) =>
  rpc.invoke('createChange', { stageId: 'local', title, ...extra } as any)
const claim = (rpc: ChangesRPC, extra: object = {}) =>
  rpc.invoke('claimChanges', {
    projectId: 'local',
    claimedBy: 'me',
    ...extra,
  } as any)

describe('questions: ask, list, answer', () => {
  test('ask returns the question and the open ones; list filters; answer records who and when', async () => {
    const { rpc } = await fresh()
    const a = await rpc.invoke('askQuestion', {
      text: 'Which payment provider takes card payments?',
      recommended: 'Stripe',
      options: ['Stripe', 'Mollie'],
    })
    assert.strictEqual(a.question.id, 'which-payment-provider-takes-card')
    assert.deepStrictEqual(
      a.open.map((q) => q.id),
      [a.question.id]
    )
    await rpc.invoke('askQuestion', {
      id: 'member-area',
      text: 'Should members get a login area?',
    })
    assert.strictEqual(
      (await rpc.invoke('listQuestions', { status: 'open' })).questions.length,
      2
    )
    const answered = await rpc.invoke('answerQuestion', {
      id: 'member-area',
      answer: 'No',
      answeredBy: person,
    })
    assert.strictEqual(answered.question.answer, 'No')
    assert.strictEqual(answered.question.answeredBy, person)
    assert.ok(answered.question.answeredAt instanceof Date)
    const ids = async (status: 'open' | 'answered' | 'all') =>
      (await rpc.invoke('listQuestions', { status })).questions.map((q) => q.id)
    assert.deepStrictEqual(await ids('answered'), ['member-area'])
    assert.strictEqual((await ids('open')).length, 1)
    assert.strictEqual((await ids('all')).length, 2)
  })

  test('answering persists across reads (dates come back as dates)', async () => {
    const { rpc } = await fresh()
    await rpc.invoke('askQuestion', {
      id: 'q-one',
      text: 'Who reads the form answers?',
    })
    await rpc.invoke('answerQuestion', {
      id: 'q-one',
      answer: 'Me',
      answeredBy: person,
    })
    const [q] = (await rpc.invoke('listQuestions', {})).questions
    assert.ok(q!.answeredAt instanceof Date)
    assert.ok(q!.createdAt instanceof Date)
  })

  test('an exact duplicate id is refused', async () => {
    const { rpc } = await fresh()
    await rpc.invoke('askQuestion', {
      id: 'pay',
      text: 'Which payment provider?',
    })
    await assert.rejects(
      rpc.invoke('askQuestion', {
        id: 'pay',
        text: 'Whether to build a member area',
      }),
      /already a question “pay”/
    )
  })

  test('a near-duplicate text is refused, open or answered', async () => {
    const { rpc } = await fresh()
    await rpc.invoke('askQuestion', {
      id: 'pay',
      text: 'Which payment provider should we use?',
    })
    await assert.rejects(
      rpc.invoke('askQuestion', {
        id: 'pay-2',
        text: 'which payment provider should we use',
      }),
      /Near-duplicate of “pay”/
    )
    await rpc.invoke('answerQuestion', {
      id: 'pay',
      answer: 'Stripe',
      answeredBy: person,
    })
    await assert.rejects(
      rpc.invoke('askQuestion', {
        text: 'Which payment provider should we use?',
      }),
      /already answered: Stripe/
    )
    // a different question is fine
    await rpc.invoke('askQuestion', {
      text: 'Who reads the sensitive answers?',
    })
  })

  test('near means 80% of the words shared; a derived id that collides gets a suffix', () => {
    assert.ok(
      nearDuplicate('Which payment provider?', 'which payment provider')
    )
    assert.ok(
      !nearDuplicate('Which payment provider?', 'Who reads the answers?')
    )
    assert.strictEqual(
      slugOf('Who reads the sensitive answers?'),
      'who-reads-the-sensitive-answers'
    )
  })

  test('answerQuestion refuses an unknown id, a blank answer and a second answer without replace', async () => {
    const { rpc } = await fresh()
    await rpc.invoke('askQuestion', {
      id: 'q-one',
      text: 'Who reads the form answers?',
    })
    await assert.rejects(
      rpc.invoke('answerQuestion', {
        id: 'nope',
        answer: 'x',
        answeredBy: person,
      }),
      /No question “nope”/
    )
    await assert.rejects(
      rpc.invoke('answerQuestion', {
        id: 'q-one',
        answer: ' ',
        answeredBy: person,
      }),
      /empty/
    )
    await rpc.invoke('answerQuestion', {
      id: 'q-one',
      answer: 'Me',
      answeredBy: person,
    })
    await assert.rejects(
      rpc.invoke('answerQuestion', {
        id: 'q-one',
        answer: 'You',
        answeredBy: person,
      }),
      /already answered.*replace/
    )
    const again = await rpc.invoke('answerQuestion', {
      id: 'q-one',
      answer: 'You',
      answeredBy: person,
      replace: true,
    })
    assert.strictEqual(again.question.answer, 'You')
  })

  test('only a person session answers: an agent answeredBy is refused', async () => {
    const { rpc } = await fresh()
    await rpc.invoke('askQuestion', {
      id: 'q-one',
      text: 'Who reads the form answers?',
    })
    for (const answeredBy of ['claude-code', 'person:', '', undefined])
      await assert.rejects(
        rpc.invoke('answerQuestion', {
          id: 'q-one',
          answer: 'Me',
          answeredBy,
        } as any),
        /person in Studio/
      )
    assert.strictEqual(
      (await rpc.invoke('listQuestions', {})).questions[0]!.answer,
      undefined
    )
  })

  test('the CLI refuses to answer, always', () => {
    assert.throws(() => refuseAnswer(), /answers come from a person in Studio/i)
    assert.match(ANSWER_REFUSAL, /person in Studio/)
  })

  test('waitsOn on ask links the changes; list by change id', async () => {
    const { rpc } = await fresh()
    const { change } = await file(rpc, 'Checkout')
    await file(rpc, 'Other')
    await rpc.invoke('askQuestion', {
      id: 'pay',
      text: 'Which payment provider?',
      waitsOn: ['1'],
    })
    await rpc.invoke('askQuestion', {
      id: 'other',
      text: 'Whether to build a member area',
    })
    const mine = await rpc.invoke('listQuestions', {
      changeId: change.changeId,
    })
    assert.deepStrictEqual(
      mine.questions.map((q) => q.id),
      ['pay']
    )
    const got = await rpc.invoke('getChange', { changeId: '1' })
    assert.deepStrictEqual((got.change as any).waitsOn, ['pay'])
    await assert.rejects(
      rpc.invoke('askQuestion', {
        text: 'Anything else entirely different',
        waitsOn: ['99'],
      }),
      /No change 99/
    )
  })
})

describe('the blocking rule', () => {
  const q = (extra: object) =>
    ({ id: 'x', text: 't', createdAt: new Date(), ...extra }) as any

  test('open with no recommendation blocks; open with one, or answered, does not', () => {
    assert.strictEqual(blocks(q({})), true)
    assert.strictEqual(blocks(q({ recommended: 'Stripe' })), false)
    assert.strictEqual(blocks(q({ answer: 'Mollie' })), false)
    assert.strictEqual(
      blocks(q({ recommended: 'Stripe', answer: 'Mollie' })),
      false
    )
    assert.strictEqual(blocks(undefined), false)
  })

  test('claim refuses a named change behind a recommendation-less question and skips it when unnamed', async () => {
    const { rpc } = await fresh()
    await file(rpc, 'Checkout')
    await file(rpc, 'Footer')
    await rpc.invoke('askQuestion', {
      id: 'pay',
      text: 'Which payment provider?',
      waitsOn: ['1'],
    })
    await assert.rejects(
      claim(rpc, { changeIds: ['1'] }),
      /#1 waits on the open question “pay”.*no recommended answer/
    )
    const taken = await claim(rpc)
    assert.deepStrictEqual(
      taken.changes.map((c) => c.shortId),
      ['2']
    )
  })

  test('with a recommended answer the change is claimable', async () => {
    const { rpc } = await fresh()
    await file(rpc, 'Checkout')
    await rpc.invoke('askQuestion', {
      id: 'pay',
      text: 'Which payment provider?',
      recommended: 'Stripe',
      waitsOn: ['1'],
    })
    const taken = await claim(rpc, { changeIds: ['1'] })
    assert.deepStrictEqual(
      taken.changes.map((c) => c.shortId),
      ['1']
    )
  })

  test('once answered the change is claimable', async () => {
    const { rpc } = await fresh()
    await file(rpc, 'Checkout')
    await rpc.invoke('askQuestion', {
      id: 'pay',
      text: 'Which payment provider?',
      waitsOn: ['1'],
    })
    await assert.rejects(claim(rpc), /Nothing ready to claim/)
    await rpc.invoke('answerQuestion', {
      id: 'pay',
      answer: 'Mollie',
      answeredBy: person,
    })
    const taken = await claim(rpc)
    assert.deepStrictEqual(
      taken.changes.map((c) => c.shortId),
      ['1']
    )
  })

  test('next skips a blocked change (claimable) and lets a recommended one through', async () => {
    const { rpc } = await fresh()
    await file(rpc, 'Checkout')
    await file(rpc, 'Members')
    await rpc.invoke('askQuestion', {
      id: 'pay',
      text: 'Which payment provider?',
      waitsOn: ['1'],
    })
    await rpc.invoke('askQuestion', {
      id: 'area',
      text: 'Whether to build a member area',
      recommended: 'No',
      waitsOn: ['2'],
    })
    const list = board(await rpc.invoke('listChanges', { projectId: 'local' }))
    const blocked = await blockedIds(rpc, list.changes as any)
    assert.deepStrictEqual(
      claimable(list, Date.now(), blocked).map((c) => c.shortId),
      ['2']
    )
    assert.deepStrictEqual(
      claimable(list, Date.now()).map((c) => c.shortId),
      ['1', '2']
    )
  })

  test('a waitsOn naming a question that does not exist blocks nothing', () => {
    assert.strictEqual(
      blockedChangeIds([{ changeId: 'c', waitsOn: ['ghost'] }], []).size,
      0
    )
  })
})

describe('waitsOn carries when a change is filed', () => {
  test('createChange keeps it, refuses unknown ids, and a plan change carries it', async () => {
    const { rpc } = await fresh()
    await rpc.invoke('askQuestion', {
      id: 'pay',
      text: 'Which payment provider?',
    })
    const { change } = await file(rpc, 'Checkout', { waitsOn: ['pay'] })
    assert.deepStrictEqual((change as any).waitsOn, ['pay'])
    const listed = await rpc.invoke('listChanges', { projectId: 'local' })
    assert.deepStrictEqual((listed.changes[0] as any).waitsOn, ['pay'])
    await assert.rejects(
      file(rpc, 'Bad', { waitsOn: ['ghost'] }),
      /not a question/
    )
    const [planned] = validatePlan(
      [
        {
          ref: 'data',
          title: 'Data',
          body: 'Add the tables. Done when you can see the orders list on the page.',
          specialist: 'build',
          waitsOn: ['pay'],
        },
      ],
      {}
    )
    assert.deepStrictEqual(planned!.waitsOn, ['pay'])
    assert.deepStrictEqual(
      validatePlan(
        [
          {
            ref: 'data',
            title: 'Data',
            body: 'Add the tables. Done when you can see the orders list on the page.',
            specialist: 'build',
          },
        ],
        {}
      )[0]!.waitsOn,
      []
    )
  })
})

describe('a store written before questions existed', () => {
  test('loads, lists no questions and takes the first one', async () => {
    const path = await tempStore()
    await writeFile(
      path,
      JSON.stringify({ nextShortId: 1, changes: [], groups: [], messages: [] })
    )
    const rpc = localChangesRPC(path)
    assert.deepStrictEqual(await rpc.invoke('listQuestions', {}), {
      questions: [],
    })
    await rpc.invoke('askQuestion', { text: 'Which payment provider?' })
    assert.strictEqual(
      JSON.parse(await readFile(path, 'utf8')).questions.length,
      1
    )
  })
})

describe('a backend without the question methods', () => {
  const lacking = (status?: number, message = 'nope'): ChangesRPC => {
    const calls: Array<[string, unknown]> = []
    const rpc = {
      calls,
      invoke: async (name: string, data: unknown) => {
        calls.push([name, data])
        if (/Question/.test(name))
          throw Object.assign(new Error(message), status ? { status } : {})
        return { message: { body: 'ok' } }
      },
    }
    return rpc as unknown as ChangesRPC
  }

  test('what counts as unsupported', () => {
    assert.ok(unsupported(Object.assign(new Error('x'), { status: 501 })))
    assert.ok(unsupported(new Error('askQuestion is not supported here')))
    assert.ok(
      !unsupported(Object.assign(new Error('No change 4'), { status: 404 }))
    )
    assert.ok(!unsupported(Object.assign(new Error('boom'), { status: 500 })))
  })

  test('list is empty on a 501 and on a "not supported" message', async () => {
    for (const rpc of [
      lacking(501),
      lacking(undefined, 'listQuestions is not supported'),
    ])
      assert.deepStrictEqual(await listQuestions(rpc, 'p1', {}), {
        questions: [],
      })
  })

  test('list still fails on a real error', async () => {
    await assert.rejects(listQuestions(lacking(500, 'boom'), 'p1', {}), /boom/)
  })

  test('add falls back to an "Open question:" line on each change it waits on', async () => {
    const rpc = lacking(501)
    const out = await addQuestion(rpc, 'p1', {
      text: 'Which payment provider?',
      recommended: 'Stripe',
      waitsOn: ['#3'],
    })
    assert.deepStrictEqual(out.notedOn, ['#3'])
    const reply = (rpc as any).calls.find(
      (c: any) => c[0] === 'replyToChange'
    )[1]
    assert.strictEqual(
      reply.body,
      'Open question: Which payment provider? (recommended: Stripe)'
    )
    assert.strictEqual(reply.changeId, '#3')
  })

  test('add with no change to put the line on says so', async () => {
    await assert.rejects(
      addQuestion(lacking(501), 'p1', { text: 'Which payment provider?' }),
      /Name the change/
    )
  })

  test('show: a change that waits on questions shows none; the claim filter blocks nothing', async () => {
    const rpc = lacking(501)
    assert.deepStrictEqual(
      await questionsOfChange(rpc, { changeId: 'c1', waitsOn: ['pay'] }),
      []
    )
    assert.strictEqual(
      (await blockedIds(rpc, [{ changeId: 'c1', waitsOn: ['pay'] }])).size,
      0
    )
  })

  test('the local queue answers a question call it does not know as 501', async () => {
    const { rpc } = await fresh()
    await assert.rejects(
      (rpc.invoke as any)('someFutureQuestionMethod', {}),
      (e: any) => e.status === 501
    )
  })
})
