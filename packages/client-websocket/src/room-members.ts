export type RoomMember = Readonly<{
  channelId: string
  userId: string
  status: 'connected' | 'disconnected'
}>

export type RoomMemberChange = {
  channelId: string
  previous?: RoomMember
  current?: RoomMember
}

export interface RoomMembers {
  get(): Record<string, RoomMember>
  get(channelId: string): RoomMember | undefined
  subscribe(listener: (change: RoomMemberChange) => void): () => void
}

export class MemberList implements RoomMembers {
  private members = new Map<string, RoomMember>()
  private listeners = new Set<(change: RoomMemberChange) => void>()

  get(): Record<string, RoomMember>
  get(channelId: string): RoomMember | undefined
  get(channelId?: string) {
    return channelId === undefined
      ? Object.fromEntries(this.members)
      : this.members.get(channelId)
  }

  subscribe(listener: (change: RoomMemberChange) => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  update(channelId: string, current?: RoomMember) {
    const previous = this.members.get(channelId)
    if (
      previous?.status === current?.status &&
      previous?.userId === current?.userId
    )
      return
    if (current) this.members.set(channelId, Object.freeze(current))
    else this.members.delete(channelId)
    for (const listener of this.listeners)
      listener({ channelId, previous, current })
  }

  replace(members: RoomMember[]) {
    const next = new Set(members.map((m) => m.channelId))
    for (const id of this.members.keys()) if (!next.has(id)) this.update(id)
    for (const member of members) this.update(member.channelId, member)
  }
}
