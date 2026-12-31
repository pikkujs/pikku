import { pikkuFeature, pikkuScenario } from '#pikku/scenario'

export const membershipCorrectionScenario = pikkuScenario<void, void>({
  title: 'A late correction changes what is known, not what was known',
  tags: ['scenario', 'graph'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const team = await scenario.given('a team', 'mintsUniqueId')
    const joiner = await scenario.given('a new member', 'mintsUniqueId')
    const january = 1767225600000 // 2026-01-01
    const february = 1769904000000 // 2026-02-01
    const asked = { teamId: team.id, at: february }

    await scenario.do(
      'the admin founds the team',
      'foundTeam',
      { teamId: team.id },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.do(
      'the team records late that someone joined in January',
      'recordMember',
      { teamId: team.id, personId: joiner.id, joinedAt: january },
      { virtualUser: virtualUsers.admin }
    )
    const today = await scenario.do(
      'who was a member in February, as known today',
      'listMembersAt',
      asked,
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then('the late member is listed', 'expectsDependents', {
      ids: today.ids,
      expected: [joiner.id],
    })
    const then = await scenario.do(
      'who was a member in February, as known in February',
      'listMembersAt',
      { ...asked, knownAt: february },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then('nobody had been recorded', 'expectsDependents', {
      ids: then.ids,
      expected: [],
    })

    await scenario.expectError(
      'an outsider cannot read the history',
      'listMembersAt',
      asked,
      { virtualUser: virtualUsers.guest, matches: 'current member' }
    )
    await scenario.do(
      'the admin leaves the team',
      'leaveTeam',
      { teamId: team.id },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.expectError(
      'having been a member grants nothing today',
      'listMembersAt',
      { teamId: team.id, at: 1798761600000 },
      { virtualUser: virtualUsers.admin, matches: 'current member' }
    )
  },
})

export const temporalGraphFeature = pikkuFeature({
  name: 'Membership history',
  description: 'Ask what was in effect, and what was known, at a moment',
  tags: ['graph'],
  scenarios: [membershipCorrectionScenario],
})
