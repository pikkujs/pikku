import { ForbiddenError, UnauthorizedError } from '#pikku/error'
import { pikkuFunc } from '#pikku/function'
import type { membership as definition } from '../membership.graph.js'

/** The team's history, for a caller who belongs to the team today. */
const asMember = async (
  membership: ReturnType<(typeof definition)['bind']>,
  userId: string | undefined,
  teamId: string
) => {
  if (!userId) throw new UnauthorizedError('Missing caller')
  const { belongsTo } = membership.scope(teamId)
  const team = membership.node('team', teamId)
  const person = (id: string) => membership.node('person', id)
  if (!(await belongsTo.has(person(userId), team))) {
    throw new ForbiddenError('Only a current member can use this team')
  }
  return { belongsTo, team, person, userId }
}

export const foundTeam = pikkuFunc<{ teamId: string }, { founder: string }>({
  expose: true,
  func: async ({ graph }, { teamId }, { session }) => {
    if (!session.userId) throw new UnauthorizedError('Missing caller')
    const { membership } = graph
    const { belongsTo } = membership.scope(teamId)
    const team = membership.node('team', teamId)
    if ((await belongsTo.incoming(team)).length) {
      throw new ForbiddenError('The team already has members')
    }
    await belongsTo.connect(membership.node('person', session.userId), team)
    return { founder: session.userId }
  },
})

export const recordMember = pikkuFunc<
  { teamId: string; personId: string; joinedAt: number },
  { recorded: boolean }
>({
  expose: true,
  func: async ({ graph }, { teamId, personId, joinedAt }, { session }) => {
    const { belongsTo, team, person } = await asMember(
      graph.membership,
      session.userId,
      teamId
    )
    return {
      recorded: await belongsTo.connect(person(personId), team, {
        at: joinedAt,
      }),
    }
  },
})

export const leaveTeam = pikkuFunc<{ teamId: string }, { left: boolean }>({
  expose: true,
  func: async ({ graph }, { teamId }, { session }) => {
    const { belongsTo, team, person, userId } = await asMember(
      graph.membership,
      session.userId,
      teamId
    )
    return { left: await belongsTo.disconnect(person(userId), team) }
  },
})

export const listMembersAt = pikkuFunc<
  { teamId: string; at: number; knownAt?: number },
  { ids: string[] }
>({
  expose: true,
  readonly: true,
  func: async ({ graph }, { teamId, at, knownAt }, { session }) => {
    const { belongsTo, team } = await asMember(
      graph.membership,
      session.userId,
      teamId
    )
    const members = await belongsTo.at(at, { knownAt }).incoming(team)
    return { ids: members.map((node) => node.id).sort() }
  },
})
