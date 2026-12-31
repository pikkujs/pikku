import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defineGraph,
  type GraphEdge,
  type GraphRelationKey,
  type GraphService,
} from '@pikku/core/graph'

/** Each call returns a graph service over empty storage, on `now` when given. */
export type TemporalGraphServiceFactory = (
  now?: () => number
) => Promise<GraphService>

const JAN_1 = Date.UTC(2026, 0, 1)
const FEB_1 = Date.UTC(2026, 1, 1)
const MAR_5 = Date.UTC(2026, 2, 5)

const social = defineGraph({
  name: 'social',
  temporal: true,
  relations: {
    belongsTo: { from: 'person', to: 'team' },
    follows: { from: 'person', to: 'person' },
    manages: { from: 'person', to: 'person' },
  },
})
const person = (id: string) => social.node('person', id)
const [alex, sam, lee, kai] = ['alex', 'sam', 'lee', 'kai'].map(person)
const team = social.node('team', 'core')
const ids = (nodes: { id: string }[]) => nodes.map((node) => node.id).sort()

/** Conformance suite for `GraphService.temporal`. Each test gets empty storage. */
export const defineTemporalGraphServiceTests = (
  name: string,
  create: TemporalGraphServiceFactory
): void => {
  const setup = async (start = 1_000, scope = 'alpha') => {
    const clock = { now: start }
    const service = await create(() => clock.now)
    return { clock, service, ...social.use(service, scope) }
  }

  describe(`TemporalGraphStore [${name}]`, () => {
    test('a correction is visible from the moment it was recorded', async () => {
      const { belongsTo } = await setup(MAR_5)
      assert.equal(await belongsTo.connect(alex, team, { at: JAN_1 }), true)
      assert.equal(await belongsTo.at(FEB_1).has(alex, team), true)
      assert.deepEqual(await belongsTo.at(FEB_1).incoming(team), [alex])
      for (const knownAt of [FEB_1, MAR_5 - 1]) {
        const then = belongsTo.at(FEB_1, { knownAt })
        assert.equal(await then.has(alex, team), false)
        assert.deepEqual(await then.incoming(team), [])
        assert.deepEqual(await then.outgoing(alex), [])
      }
      const known = belongsTo.at(FEB_1, { knownAt: MAR_5 })
      assert.equal(await known.has(alex, team), true)
      assert.deepEqual(await known.outgoing(alex), [team])
    })

    test('intervals are half open, repeat after a gap and can stay open', async () => {
      const { belongsTo } = await setup()
      await belongsTo.connect(alex, team, { at: 100 })
      await belongsTo.disconnect(alex, team, { at: 200 })
      await belongsTo.connect(alex, team, { at: 300 })
      for (const [at, expected] of [
        [99, false],
        [100, true],
        [199, true],
        [200, false],
        [299, false],
        [300, true],
        [Number.MAX_SAFE_INTEGER, true],
      ] as const) {
        assert.equal(await belongsTo.at(at).has(alex, team), expected, `${at}`)
      }
      assert.equal(await belongsTo.has(alex, team), true)
    })

    for (const { title, writes, at, change, connected } of [
      {
        title: 'a disconnect on a clock behind its connect',
        writes: [['connect', 100]],
        at: 95,
        change: 'disconnect',
        connected: false,
      },
      {
        title: 'a connect on a clock behind its disconnect',
        writes: [
          ['connect', 50],
          ['disconnect', 100],
        ],
        at: 95,
        change: 'connect',
        connected: true,
      },
      {
        title: 'a disconnect on a clock behind a rejoin and an earlier leave',
        writes: [
          ['connect', 50],
          ['disconnect', 90],
          ['connect', 100],
        ],
        at: 80,
        change: 'disconnect',
        connected: false,
      },
    ] as const) {
      test(`${title} is not lost`, async () => {
        const { clock, follows } = await setup()
        for (const [write, time] of writes) {
          clock.now = time
          assert.equal(await follows[write](alex, sam), true)
        }
        clock.now = at
        assert.equal(await follows[change](alex, sam), true)
        assert.equal(await follows[change](alex, sam), false)
        for (const now of [95, 100, 1_000_000]) {
          clock.now = now
          assert.equal(await follows.has(alex, sam), connected, `${now}`)
          assert.deepEqual(
            ids(await follows.outgoing(alex, { depth: 2 })),
            connected ? ['sam'] : [],
            `${now}`
          )
          assert.deepEqual(
            ids(await follows.incoming(sam)),
            connected ? ['alex'] : [],
            `${now}`
          )
        }
      })
    }

    test('a default disconnect does not cancel a connect still to come', async () => {
      const { clock, follows } = await setup()
      assert.equal(await follows.connect(alex, sam, { at: 5_000 }), true)
      assert.equal(await follows.disconnect(alex, sam), false)
      assert.equal(await follows.connect(alex, sam), true)
      clock.now = 2_000
      assert.equal(await follows.disconnect(alex, sam), true)
      assert.equal(await follows.has(alex, sam), false)
      clock.now = 4_999
      assert.equal(await follows.has(alex, sam), false)
      assert.deepEqual(await follows.outgoing(alex), [])
      clock.now = 5_000
      assert.equal(await follows.has(alex, sam), true)
      assert.deepEqual(ids(await follows.outgoing(alex)), ['sam'])
    })

    for (const { title, ahead, change, before, after } of [
      {
        title: 'disconnect',
        ahead: [['connect', 500]],
        change: 'disconnect',
        before: true,
        after: false,
      },
      {
        title: 'connect',
        ahead: [
          ['connect', 100],
          ['disconnect', 200],
        ],
        change: 'connect',
        before: false,
        after: true,
      },
    ] as const) {
      test(`a ${title} scheduled after a clock was far ahead still waits for its date`, async () => {
        const { clock, follows } = await setup()
        clock.now = 1_000_000
        for (const [write, at] of ahead) await follows[write](alex, sam, { at })
        clock.now = 1_000
        assert.equal(await follows[change](alex, sam, { at: 2_000 }), true)
        for (const [now, connected] of [
          [1_000, before],
          [1_999, before],
          [2_000, after],
        ] as const) {
          clock.now = now
          assert.equal(await follows.has(alex, sam), connected, `${now}`)
          assert.deepEqual(
            ids(await follows.outgoing(alex)),
            connected ? ['sam'] : [],
            `${now}`
          )
          assert.deepEqual(
            ids(await follows.incoming(sam)),
            connected ? ['alex'] : [],
            `${now}`
          )
        }
      })
    }

    test('a change dated now or earlier stays in effect on a clock behind', async () => {
      const { clock, follows } = await setup()
      assert.equal(await follows.connect(alex, sam, { at: 1_000 }), true)
      assert.equal(await follows.connect(sam, lee, { at: 990 }), true)
      clock.now = 950
      assert.equal(await follows.has(alex, sam), true)
      assert.equal(await follows.has(sam, lee), true)
      assert.deepEqual(ids(await follows.outgoing(alex, { depth: 2 })), [
        'lee',
        'sam',
      ])
    })

    test('a disconnect still to come leaves the edge in every walk', async () => {
      const { follows } = await setup()
      await follows.connect(alex, sam)
      await follows.connect(sam, lee)
      assert.equal(await follows.disconnect(alex, sam, { at: 5_000 }), true)
      assert.equal(await follows.disconnect(sam, lee, { at: 5_000 }), true)
      assert.deepEqual(ids(await follows.outgoing(alex)), ['sam'])
      assert.deepEqual(ids(await follows.outgoing(alex, { depth: 2 })), [
        'lee',
        'sam',
      ])
      assert.deepEqual(ids(await follows.incoming(lee)), ['sam'])
      assert.deepEqual(ids(await follows.incoming(lee, { depth: 2 })), [
        'alex',
        'sam',
      ])
    })

    test('a change dated in the future is not in effect yet', async () => {
      const { clock, belongsTo } = await setup()
      await belongsTo.connect(alex, team, { at: 5_000 })
      assert.equal(await belongsTo.has(alex, team), false)
      assert.deepEqual(await belongsTo.incoming(team), [])
      clock.now = 5_000
      assert.equal(await belongsTo.has(alex, team), true)
    })

    test('a backdated connect keeps a disconnect recorded before it', async () => {
      const { belongsTo } = await setup()
      assert.equal(await belongsTo.disconnect(alex, team, { at: 300 }), true)
      assert.equal(await belongsTo.connect(alex, team, { at: 100 }), true)
      assert.equal(await belongsTo.at(299).has(alex, team), true)
      assert.equal(await belongsTo.at(300).has(alex, team), false)
      assert.equal(await belongsTo.has(alex, team), false)
    })

    test('records that arrive out of order converge', async () => {
      const changes = [
        ['connect', 100],
        ['disconnect', 200],
        ['connect', 300],
      ] as const
      for (const order of [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ]) {
        const { belongsTo } = await setup()
        for (const index of order) {
          const [change, at] = changes[index]!
          assert.equal(await belongsTo[change](alex, team, { at }), true)
        }
        const states: boolean[] = []
        for (const at of [99, 100, 199, 200, 299, 300]) {
          states.push(await belongsTo.at(at).has(alex, team))
        }
        assert.deepEqual(
          states,
          [false, true, true, false, false, true],
          order.join()
        )
      }
    })

    test('the opposite change at the same instant corrects a mistake', async () => {
      const { clock, belongsTo } = await setup()
      await belongsTo.connect(alex, team, { at: 100 })
      clock.now = 2_000
      assert.equal(await belongsTo.disconnect(alex, team, { at: 100 }), true)
      assert.equal(await belongsTo.at(150).has(alex, team), false)
      assert.equal(
        await belongsTo.at(150, { knownAt: 1_999 }).has(alex, team),
        true
      )
      clock.now = 3_000
      assert.equal(await belongsTo.connect(alex, team, { at: 100 }), true)
      assert.equal(await belongsTo.at(150).has(alex, team), true)
      assert.equal(
        await belongsTo.at(150, { knownAt: 2_000 }).has(alex, team),
        false
      )
    })

    test('a write returns true only when it appends a record', async () => {
      const { clock, belongsTo } = await setup()
      assert.equal(await belongsTo.connect(alex, team, { at: 100 }), true)
      assert.equal(await belongsTo.connect(alex, team, { at: 100 }), false)
      // Another instant is another record, even while already connected.
      assert.equal(await belongsTo.connect(alex, team, { at: 101 }), true)
      assert.equal(await belongsTo.connect(alex, team), false)
      clock.now = 2_000
      assert.equal(await belongsTo.disconnect(alex, team), true)
      assert.equal(await belongsTo.disconnect(alex, team), false)
      assert.equal(await belongsTo.has(alex, team), false)
      assert.equal(await belongsTo.at(1_999).has(alex, team), true)
      assert.equal(await belongsTo.connect(alex, team), true)
      assert.equal(await belongsTo.has(alex, team), true)
    })

    test('a write without a time that changes nothing appends nothing', async () => {
      const { clock, belongsTo } = await setup()
      assert.equal(await belongsTo.disconnect(alex, team), false)
      await belongsTo.connect(alex, team, { at: 100 })
      // Had the disconnect been stored at 1000 it would still apply here.
      clock.now = 2_000
      assert.equal(await belongsTo.has(alex, team), true)
      assert.equal(await belongsTo.connect(alex, team), false)
      // Had that connect been stored at 2000 it would outlast this disconnect.
      await belongsTo.disconnect(alex, team, { at: 500 })
      assert.equal(await belongsTo.has(alex, team), false)
    })

    test('recorded times rise within a millisecond and across a clock step back', async () => {
      const { clock, belongsTo } = await setup()
      assert.equal(await belongsTo.connect(alex, team, { at: 100 }), true)
      assert.equal(await belongsTo.disconnect(alex, team, { at: 100 }), true)
      clock.now = 500
      assert.equal(await belongsTo.connect(alex, team, { at: 100 }), true)
      // Without knownAt nothing filters on the record time.
      assert.equal(await belongsTo.at(100).has(alex, team), true)
      for (const [knownAt, expected] of [
        [999, false],
        [1_000, true],
        [1_001, false],
        [1_002, true],
      ] as const) {
        assert.equal(
          await belongsTo.at(100, { knownAt }).has(alex, team),
          expected,
          `${knownAt}`
        )
      }
    })

    test('concurrent identical writes append exactly one record', async () => {
      const { clock, belongsTo } = await setup()
      for (const options of [{ at: 100 }, undefined]) {
        for (const change of ['disconnect', 'connect'] as const) {
          if (options === undefined) clock.now += 1_000
          if (change === 'disconnect') {
            await belongsTo.connect(alex, team, options)
          }
          const results = await Promise.all(
            Array.from({ length: 8 }, () =>
              belongsTo[change](alex, team, options)
            )
          )
          assert.equal(results.filter(Boolean).length, 1, change)
        }
      }
    })

    test('concurrent opposite writes all settle on one state', async () => {
      const { belongsTo } = await setup()
      await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          belongsTo[i % 2 ? 'connect' : 'disconnect'](alex, team, { at: 100 })
        )
      )
      const connected = await belongsTo.has(alex, team)
      assert.deepEqual(await belongsTo.incoming(team), connected ? [alex] : [])
    })

    test('a path whose edges never coexisted is never returned', async () => {
      const { follows } = await setup()
      await follows.connect(alex, sam, { at: 100 })
      await follows.disconnect(alex, sam, { at: 200 })
      await follows.connect(sam, lee, { at: 200 })
      await follows.disconnect(sam, lee, { at: 300 })
      for (const at of [99, 100, 199, 200, 299, 300]) {
        const view = follows.at(at)
        assert.ok(
          !ids(await view.outgoing(alex, { depth: 5 })).includes('lee'),
          `${at}`
        )
        assert.ok(
          !ids(await view.incoming(lee, { depth: 5 })).includes('alex'),
          `${at}`
        )
      }
      assert.deepEqual(
        ids(await follows.at(150).outgoing(alex, { depth: 5 })),
        ['sam']
      )
      assert.deepEqual(ids(await follows.at(250).incoming(lee, { depth: 5 })), [
        'sam',
      ])
    })

    test('every hop uses the same moment and both directions agree', async () => {
      const { clock, follows } = await setup()
      await follows.connect(alex, sam, { at: 100 })
      await follows.connect(sam, lee, { at: 100 })
      await follows.connect(lee, kai, { at: 300 })
      clock.now = 2_000
      await follows.connect(alex, kai, { at: 100 })
      await follows.disconnect(sam, lee, { at: 400 })
      for (const [validAt, knownAt, forward, backward] of [
        [200, undefined, ['kai', 'lee', 'sam'], ['alex']],
        [350, undefined, ['kai', 'lee', 'sam'], ['alex', 'lee', 'sam']],
        [350, 1_999, ['kai', 'lee', 'sam'], ['alex', 'lee', 'sam']],
        [450, undefined, ['kai', 'sam'], ['alex', 'lee']],
        [450, 1_999, ['kai', 'lee', 'sam'], ['alex', 'lee', 'sam']],
        [50, undefined, [], []],
      ] as const) {
        const view = follows.at(validAt, { knownAt })
        const label = `${validAt}/${knownAt}`
        assert.deepEqual(
          ids(await view.outgoing(alex, { depth: 3 })),
          forward,
          label
        )
        assert.deepEqual(
          ids(await view.incoming(kai, { depth: 3 })),
          backward,
          label
        )
        for (const source of [alex, sam, lee, kai]) {
          for (const target of await view.outgoing(source)) {
            assert.equal(await view.has(source, target), true)
            assert.ok(
              ids(await view.incoming(target)).includes(source.id),
              label
            )
          }
        }
      }
    })

    test('a traversal of the present follows only edges in effect now', async () => {
      const { follows } = await setup()
      await follows.connect(alex, sam)
      await follows.connect(sam, lee)
      await follows.connect(lee, kai, { at: 5_000 })
      assert.deepEqual(ids(await follows.outgoing(alex, { depth: 3 })), [
        'lee',
        'sam',
      ])
      assert.deepEqual(ids(await follows.incoming(lee, { depth: 3 })), [
        'alex',
        'sam',
      ])
    })

    test('cycles and self edges follow the depth rules of a plain graph', async () => {
      const { follows } = await setup()
      for (const [from, to] of [
        [alex, sam],
        [alex, lee],
        [sam, kai],
        [lee, kai],
        [kai, alex],
      ] as const) {
        await follows.connect(from, to, { at: 100 })
      }
      const view = follows.at(100)
      assert.deepEqual(
        ids(await view.outgoing(alex, { depth: Number.MAX_SAFE_INTEGER })),
        ['kai', 'lee', 'sam']
      )
      assert.deepEqual(ids(await view.incoming(kai, { depth: 2 })), [
        'alex',
        'lee',
        'sam',
      ])
      await follows.connect(alex, alex, { at: 100 })
      assert.deepEqual(ids(await view.outgoing(alex, { depth: 9 })), [
        'alex',
        'kai',
        'lee',
        'sam',
      ])
    })

    test('a long history does not count towards the depth of a walk', async () => {
      const { follows } = await setup()
      await follows.connect(alex, sam, { at: 100 })
      await follows.connect(sam, lee, { at: 100 })
      for (let at = 101; at <= 121; at++) {
        await follows[at % 2 ? 'disconnect' : 'connect'](alex, kai, { at })
      }
      assert.deepEqual(ids(await follows.outgoing(alex, { depth: 2 })), [
        'lee',
        'sam',
      ])
    })

    test('graph, scope, relation and endpoint types never share history', async () => {
      const { clock, service, follows, manages } = await setup()
      await follows.connect(alex, sam, { at: 100 })
      const other = defineGraph({
        name: 'other',
        temporal: true,
        relations: social.relations,
      })
      const typed = defineGraph({
        name: 'social',
        temporal: true,
        relations: {
          follows: { from: 'person', to: 'bot' },
          manages: { from: 'bot', to: 'person' },
        },
      })
      const bot = <T extends 'person' | 'bot'>(type: T, id: string) =>
        typed.node(type, id)
      for (const relation of [
        other.use(service, 'alpha').follows,
        social.use(service, 'beta').follows,
        manages,
      ]) {
        assert.equal(await relation.has(alex, sam), false)
        assert.deepEqual(await relation.outgoing(alex, { depth: 2 }), [])
        assert.deepEqual(await relation.incoming(sam), [])
        assert.equal(await relation.disconnect(alex, sam), false)
      }
      const swapped = typed.use(service, 'alpha')
      assert.equal(
        await swapped.follows.has(bot('person', 'alex'), bot('bot', 'sam')),
        false
      )
      assert.equal(
        await swapped.manages.has(bot('bot', 'alex'), bot('person', 'sam')),
        false
      )
      clock.now = 2_000
      assert.equal(await follows.has(alex, sam), true)
    })

    for (const [field, graph, scope, relation, from, to] of [
      ['graph', 'other', 'alpha', 'follows', 'person', 'person'],
      ['scope', 'social', 'beta', 'follows', 'person', 'person'],
      ['relation', 'social', 'alpha', 'manages', 'person', 'person'],
      ['from type', 'social', 'alpha', 'follows', 'bot', 'person'],
      ['to type', 'social', 'alpha', 'follows', 'person', 'bot'],
    ] as const) {
      test(`a walk ignores the records of another ${field}`, async () => {
        const { service, follows } = await setup()
        await follows.connect(alex, sam, { at: 100 })
        await follows.connect(sam, lee, { at: 100 })
        const other = defineGraph({
          name: graph,
          temporal: true,
          relations: { [relation]: { from, to } },
        }).use(service, scope)[relation]!
        const a = (id: string) => ({ type: from, id })
        const b = (id: string) => ({ type: to, id })
        await other.disconnect(a('alex'), b('sam'), { at: 200 })
        await other.disconnect(a('sam'), b('lee'), { at: 200 })
        await other.connect(a('alex'), b('kai'), { at: 100 })
        await other.connect(a('sam'), b('kai'), { at: 100 })

        for (const view of [follows, follows.at(300)]) {
          assert.equal(await view.has(alex, sam), true)
          assert.equal(await view.has(alex, kai), false)
          assert.deepEqual(ids(await view.outgoing(alex)), ['sam'])
          assert.deepEqual(ids(await view.outgoing(alex, { depth: 3 })), [
            'lee',
            'sam',
          ])
          assert.deepEqual(ids(await view.incoming(lee, { depth: 3 })), [
            'alex',
            'sam',
          ])
          assert.deepEqual(await view.incoming(kai, { depth: 3 }), [])
        }
      })
    }

    test('history is stored apart from the edges of a plain graph', async () => {
      const { service, follows } = await setup()
      const plain = defineGraph({
        name: 'social',
        relations: social.relations,
      }).use(service, 'alpha').follows
      await plain.connect(alex, sam)
      assert.equal(await follows.has(alex, sam), false)
      await follows.connect(alex, lee)
      assert.deepEqual(await plain.outgoing(alex), [sam])
      assert.deepEqual(await follows.outgoing(alex), [lee])
    })

    test('identifiers stay opaque through history', async () => {
      const { follows } = await setup()
      const opaque = [
        'true',
        'false',
        '{"id":1}',
        '[]',
        '2026-01-02T03:04:05Z',
        "🐥'",
      ]
      await follows.connect(alex, sam)
      for (const id of opaque) await follows.connect(sam, person(id))
      assert.deepEqual(ids(await follows.outgoing(sam)), [...opaque].sort())
      assert.deepEqual(
        ids(await follows.outgoing(alex, { depth: 2 })),
        [...opaque, 'sam'].sort()
      )
      assert.equal(await follows.has(sam, person('true')), true)
    })

    test('negative and zero instants are ordinary instants', async () => {
      const { belongsTo } = await setup()
      await belongsTo.connect(alex, team, { at: -100 })
      await belongsTo.disconnect(alex, team, { at: 0 })
      assert.equal(await belongsTo.at(-1).has(alex, team), true)
      assert.equal(await belongsTo.at(0).has(alex, team), false)
      assert.equal(await belongsTo.at(-101).has(alex, team), false)
    })

    test('on its own clock racing writes still append one record', async () => {
      const service = await create()
      const { follows } = social.use(service, 'alpha')
      for (let round = 0; round < 10; round++) {
        for (const change of ['connect', 'disconnect'] as const) {
          const results = await Promise.all(
            Array.from({ length: 8 }, () => follows[change](alex, sam))
          )
          assert.equal(results.filter(Boolean).length, 1, `${change} ${round}`)
        }
      }
    })

    test('on its own clock a write is readable straight away', async () => {
      const service = await create()
      const { follows } = social.use(service, 'alpha')
      assert.equal(await follows.connect(alex, sam), true)
      assert.equal(await follows.has(alex, sam), true)
      assert.equal(await follows.connect(sam, lee), true)
      assert.deepEqual(ids(await follows.outgoing(alex, { depth: 2 })), [
        'lee',
        'sam',
      ])
      assert.equal(await follows.disconnect(alex, sam), true)
      assert.equal(await follows.has(alex, sam), false)
      assert.equal(await follows.connect(alex, sam), true)
      assert.equal(await follows.has(alex, sam), true)
      assert.equal(
        await follows.at(Date.now() - 3_600_000).has(alex, sam),
        false
      )
    })

    const removable = async () => {
      const context = await setup()
      return { ...context, bound: social.bind(context.service) }
    }

    test('anonymise changes the ID and no answer of any read', async () => {
      const { clock, bound, service, follows, manages, belongsTo } =
        await removable()
      await follows.connect(alex, sam, { at: 100 })
      await follows.connect(sam, lee, { at: 100 })
      await follows.connect(sam, sam, { at: 100 })
      await manages.connect(sam, kai, { at: 200 })
      await manages.connect(lee, sam, { at: 200 })
      await belongsTo.connect(sam, team, { at: 100 })
      clock.now = 2_000
      await follows.disconnect(sam, lee, { at: 300 })
      await follows.connect(kai, sam, { at: 5_000 })

      // Every relation, moment and direction, keyed to compare before and after.
      const answers = async (subject: string) => {
        const found: Record<string, string[]> = {}
        const views = (relation: typeof follows) =>
          [
            ['now', relation],
            ['150', relation.at(150)],
            ['350', relation.at(350)],
            ['350 known at 1999', relation.at(350, { knownAt: 1_999 })],
            ['6000', relation.at(6_000)],
          ] as const
        const named = (nodes: { id: string }[]) =>
          nodes.map(({ id }) => (id === subject ? 'sam' : id)).sort()
        for (const [relationName, relation] of [
          ['follows', follows],
          ['manages', manages],
        ] as const) {
          for (const [moment, view] of views(relation)) {
            for (const node of [alex, person(subject), lee, kai]) {
              const key = `${relationName} ${moment} ${named([node])[0]}`
              found[`${key} out`] = named(await view.outgoing(node))
              found[`${key} in`] = named(await view.incoming(node))
              found[`${key} far`] = named(
                await view.outgoing(node, { depth: 3 })
              )
            }
          }
        }
        for (const at of [150, 6_000]) {
          found[`belongsTo ${at}`] = named(
            await belongsTo.at(at).incoming(team)
          )
        }
        return found
      }

      const before = await answers('sam')
      assert.equal(await bound.anonymise('alpha', sam), true)
      const id = (await belongsTo.incoming(team))[0]!.id
      assert.ok(id && id !== 'sam')
      assert.deepEqual(await answers(id), before)
      assert.equal(await follows.has(person(id), person(id)), true)
      for (const relation of [follows, manages]) {
        for (const at of [150, 6_000]) {
          assert.deepEqual(await relation.at(at).outgoing(sam), [])
          assert.deepEqual(await relation.at(at).incoming(sam), [])
        }
      }
      assert.deepEqual(await belongsTo.outgoing(sam), [])
      assert.equal(await bound.anonymise('alpha', sam), false)
      assert.equal(await bound.erase('alpha', sam), false)

      // Records go on being written under the new ID, and the old one is free.
      assert.equal(await follows.connect(alex, person(id)), false)
      assert.equal(await follows.disconnect(alex, person(id)), true)
      assert.equal(await follows.connect(sam, alex), true)
      assert.equal(await follows.connect(alex, sam), true)
      assert.deepEqual(await follows.outgoing(sam), [alex])
      assert.equal(await follows.at(150).has(alex, sam), false)
      assert.equal(
        await service.temporal!.anonymise(
          { graph: 'social', scope: 'alpha', type: 'person' },
          'nobody'
        ),
        false
      )
    })

    test('erase deletes every record of the node and no other', async () => {
      const { bound, follows, manages, belongsTo } = await removable()
      await follows.connect(alex, sam, { at: 100 })
      await follows.disconnect(alex, sam, { at: 200 })
      await follows.connect(sam, sam, { at: 100 })
      await follows.connect(alex, lee, { at: 100 })
      await manages.connect(sam, kai, { at: 100 })
      await belongsTo.connect(sam, team, { at: 100 })
      await belongsTo.connect(alex, team, { at: 100 })

      assert.equal(await bound.erase('alpha', sam), true)
      for (const relation of [follows, manages]) {
        for (const view of [relation, relation.at(150, { knownAt: 1_000 })]) {
          assert.deepEqual(await view.outgoing(sam), [])
          assert.deepEqual(await view.incoming(sam), [])
        }
      }
      assert.deepEqual(await manages.incoming(kai), [])
      assert.deepEqual(await follows.outgoing(alex), [lee])
      assert.deepEqual(await belongsTo.incoming(team), [alex])
      assert.equal(await bound.erase('alpha', sam), false)
      assert.equal(await bound.anonymise('alpha', sam), false)
      assert.equal(await follows.connect(alex, sam, { at: 100 }), true)
    })

    for (const method of ['anonymise', 'erase'] as const) {
      test(`${method} covers a relation the definition no longer has`, async () => {
        const { service, bound } = await removable()
        const earlier = defineGraph({
          name: 'social',
          temporal: true,
          relations: { mentors: { from: 'person', to: 'person' } },
        }).use(service, 'alpha').mentors
        await earlier.connect(alex, sam)
        await earlier.connect(sam, lee)
        assert.equal(await bound[method]('alpha', sam), true)
        assert.equal(await earlier.has(alex, sam), false)
        assert.equal(await earlier.has(sam, lee), false)
        const left = method === 'erase' ? 0 : 1
        assert.equal((await earlier.outgoing(alex)).length, left)
        assert.equal((await earlier.incoming(lee)).length, left)
      })

      test(`${method} leaves the same ID of another type, scope or graph`, async () => {
        const { service } = await removable()
        const relations = {
          owns: { from: 'person', to: 'bot' },
          serves: { from: 'bot', to: 'person' },
        } as const
        const typed = defineGraph({ name: 'social', temporal: true, relations })
        const other = defineGraph({ name: 'other', temporal: true, relations })
        const human = typed.node('person', 'sam')
        const bot = typed.node('bot', 'sam')
        const friend = typed.node('person', 'alex')
        const here = typed.use(service, 'alpha')
        const elsewhere = [
          typed.use(service, 'beta'),
          other.use(service, 'alpha'),
        ]
        for (const graph of [here, ...elsewhere]) {
          await graph.owns.connect(human, bot)
          await graph.serves.connect(bot, friend)
        }

        assert.equal(await typed.bind(service)[method]('alpha', human), true)
        assert.equal(await here.owns.has(human, bot), false)
        assert.deepEqual(await here.serves.outgoing(bot), [friend])
        const owners = await here.owns.incoming(bot)
        assert.equal(owners.length, method === 'erase' ? 0 : 1)
        assert.ok(owners.every(({ id }) => id && id !== 'sam'))
        for (const graph of elsewhere) {
          assert.equal(await graph.owns.has(human, bot), true)
          assert.equal(await graph.serves.has(bot, friend), true)
        }
        assert.equal(await typed.bind(service)[method]('gamma', human), false)
      })
    }

    test('a removal refuses a bad scope or node', async () => {
      const { bound, follows } = await removable()
      await follows.connect(alex, sam)
      const company = JSON.parse('{"type":"company","id":"acme"}')
      for (const method of ['anonymise', 'erase'] as const) {
        await assert.rejects(bound[method](' ', sam), /scope/)
        await assert.rejects(bound[method]('alpha', company), /node type/)
        await assert.rejects(
          bound[method]('alpha', { type: 'person', id: '' }),
          /node id/
        )
      }
      assert.equal(await follows.has(alex, sam), true)
    })

    test('an ordinary graph has nothing to anonymise or erase', async () => {
      const { service } = await setup()
      const plain = defineGraph({
        name: 'social',
        relations: social.relations,
      }).bind(service)
      assert.ok(!('anonymise' in plain))
      assert.ok(!('erase' in plain))
    })
  })

  const key: GraphRelationKey = {
    graph: 'social',
    scope: 'alpha',
    relation: 'follows',
    from: 'person',
    to: 'person',
  }
  const spell = (value: object) => JSON.stringify(Object.values(value))
  const spelled = (values: object[]) => values.map(spell).sort()

  /** Follow the pages to the end, `limit` items at a time. */
  const all = async <Item>(
    read: (page: { after?: Item; limit: number }) => Promise<Item[]>,
    limit: number
  ) => {
    const items: Item[] = []
    let page: Item[]
    do {
      page = await read({ after: items[items.length - 1], limit })
      assert.ok(page.length <= limit)
      items.push(...page)
    } while (page.length === limit)
    return items
  }

  for (const temporal of [false, true]) {
    describe(`graph catalog [${name}] (temporal: ${temporal})`, () => {
      const held = async (t: { skip(reason: string): void }) => {
        const service = await create(() => 1_000)
        const store = temporal ? service.temporal! : service
        if (!store.catalog) t.skip('this provider has no catalog')
        return { store, catalog: store.catalog }
      }

      test('pages through every relation and scope once', async (t) => {
        const { store, catalog } = await held(t)
        if (!catalog) return
        assert.deepEqual(await catalog.relations({ limit: 10 }), [])
        const names = ['a', 'A', 'true', 'é', '{"a":1}', '2026-01-02T03:04:05Z']
        const expected = names.flatMap((scope) => [
          { ...key, scope },
          { ...key, scope, relation: 'manages' },
          { ...key, scope, to: 'team' },
          { ...key, scope, graph: 'other' },
        ])
        for (const relation of expected) {
          await store.connect(relation, 'x', 'y')
          await store.connect(relation, 'x', 'z')
        }
        const pages = await all<GraphRelationKey>(
          (page) => catalog.relations(page),
          5
        )
        const parts = ({
          graph,
          scope,
          relation,
          from,
          to,
        }: GraphRelationKey) => [graph, scope, relation, from, to]
        assert.deepEqual(
          pages.map((k) => spell(parts(k))).sort(),
          expected.map((k) => spell(parts(k))).sort()
        )
        assert.deepEqual(await catalog.relations({ limit: 100 }), pages)
        const groups = pages.map((k) => spell([k.graph, k.scope]))
        assert.equal(groups.filter((g, i) => g !== groups[i - 1]).length, 12)
      })

      test('pages through the edges of one relation once', async (t) => {
        const { store, catalog } = await held(t)
        if (!catalog) return
        const ids = ['a', 'A', 'a"b', 'true', '[]', '🐥', 'é']
        const expected = ids.flatMap((from) => ids.map((to) => ({ from, to })))
        for (const { from, to } of expected) await store.connect(key, from, to)
        for (const other of [
          { ...key, scope: 'beta' },
          { ...key, relation: 'manages' },
          { ...key, to: 'team' },
        ]) {
          await store.connect(other, 'not', 'this')
        }
        const read = async (page: { after?: GraphEdge; limit: number }) =>
          (await catalog.edges(key, page, {})).map(({ from, to }) => ({
            from,
            to,
          }))
        assert.deepEqual(spelled(await all(read, 5)), spelled(expected))
        await store.disconnect(key, 'a', 'A')
        const left = await read({ limit: 100 })
        assert.equal(left.length, expected.length - 1)
        assert.ok(!left.some(({ from, to }) => from === 'a' && to === 'A'))
      })
    })
  }

  test(`TemporalGraphStore [${name}] lists the edges of a moment, each with its start`, async (t) => {
    const clock = { now: 1_000 }
    const store = (await create(() => clock.now)).temporal!
    const { catalog } = store
    if (!catalog) return t.skip('this provider has no catalog')
    const at = (validAt?: number, knownAt?: number) =>
      catalog.edges(key, { limit: 10 }, { validAt, knownAt })
    await store.connect(key, 'alex', 'sam', 100)
    await store.disconnect(key, 'alex', 'sam', 200)
    await store.connect(key, 'alex', 'sam', 300)
    await store.connect(key, 'alex', 'lee', 5_000)
    const link = { from: 'alex', to: 'sam' }
    assert.deepEqual(await at(99), [])
    assert.deepEqual(await at(150), [{ ...link, since: 100 }])
    assert.deepEqual(await at(200), [])
    assert.deepEqual(await at(), [{ ...link, since: 300 }])
    assert.equal((await at(5_000)).length, 2)
    assert.deepEqual(await at(150, 999), [])
    clock.now = 2_000
    await store.disconnect(key, 'alex', 'sam')
    await store.disconnect(key, 'alex', 'lee', 5_000)
    assert.deepEqual(await at(), [])
    // Every edge ended, and the history is still there to look at.
    assert.equal((await catalog.relations({ limit: 10 })).length, 1)
    await store.erase(
      { graph: 'social', scope: 'alpha', type: 'person' },
      'alex'
    )
    assert.deepEqual(await catalog.relations({ limit: 10 }), [])
  })
}
