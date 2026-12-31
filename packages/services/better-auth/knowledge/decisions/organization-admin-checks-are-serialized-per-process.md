---
type: decision
title: Organization admin checks are serialized per process, not across processes
description: admin-organizations.ts runs each check and its write one at a time per organization within a process, keeps hooks and mail outside that queue, logs after-hook failures instead of failing a saved change, and leaves cross-process races open because closing them needs constraints in better-auth's schema
tags: better-auth, organizations, admin, concurrency
---

# Organization admin checks are serialized per process, not across processes

The admin addon's organization functions (`admin-organizations.ts`) write
through better-auth's adapter, not the organization plugin's endpoints. They
re-implement the plugin's checks: last owner, member limit, duplicate member,
pending invitation, last team, team size.

## What holds

- **One at a time per organization, in one process.** Role changes, member
  adds and removals, invitations, team deletion and organization deletion run
  their check and their write in `serially('org:<id>')`. Two requests for the
  same organization in one process cannot interleave.
- **Host callbacks run outside that queue.** The organization hooks,
  `sendInvitationEmail`, `membershipLimit`, `maximumMembersPerTeam` and
  better-auth's session hooks are host code that may call back into the same
  organization. Inside the queue such a call would wait on itself. Their
  results are worked out first; inside the queue the organization is read
  again (an add behind a deletion is a 404), its own member limit is read
  again (the limit setter is queued too), and a removal is refused if the
  membership row it approved was replaced meanwhile.
- **A before-hook refusal is the error. An after-hook failure is logged.** By
  the time an after-hook runs the change is saved. Failing the call would tell
  the caller it did not happen, and a retry would meet the saved change as a
  conflict. A failing after-hook is logged on better-auth's logger
  (`ctx.logger.error`) and the call succeeds.
- **No decision reads a capped page.** Owners, members, teams and invitations
  are read a page at a time until the end (`rowsOf` / `everyRow`). Counts use
  the adapter's `count`.
- **A failed check after a write undoes the write.** When the read that
  follows an insert (the race check for adds and invitations) itself fails,
  the inserted row is deleted before the error goes on, so a retry does not
  meet its own half-finished attempt. If that delete fails too, the row is
  logged by id and stays: it is a real member or pending invitation, which
  `removeOrganizationMember` or `cancelInvitation` undoes.
- **Cascades without real transactions can be finished by a retry.**
  better-auth gives every adapter a `transaction()`. With its `transaction`
  config off, that only runs the callback, with no rollback.
  `hasRealTransactions` reads `adapter.options.adapterConfig.transaction` to
  tell. Without real transactions, every cascade deletes the row the call is
  about last: the organization, the member, the team. A failure part way
  leaves that row, and running the same call again finishes the job. Member
  removal then recounts every team of the organization, since a retry no
  longer sees which memberships the failed attempt removed.
- **Sessions in secondary storage are cleared too, first.** better-auth reads
  a session from `secondaryStorage` before the database. Removing a member,
  deleting a team or deleting an organization clears, through
  `internalAdapter.updateSession`, the stored sessions that point at it:
  members' sessions, plus database session rows naming it (former members).
  This runs before anything is deleted, so a failed write or a session hook
  that refuses (`updateSession` returning null) stops the call with nothing
  deleted, and the same call can be run again. Each session is read again just
  before its write; an active id is cleared if it is among what is being
  deleted, and a switch to anything else is kept. That narrows, but does not
  close, the race with a set-active call: `secondaryStorage` has only get and
  set, no conditional write. If someone joins (or a team is made) while this
  runs, the deletion is refused inside the queue with nothing deleted, and the
  same call run again clears their sessions too. The bulk database update is
  kept for database sessions.

## What does not hold, and why

The queue is a `Map` in one process. With several processes, these races stay
open:

- Two demotions or removals of different owners can each see two owners and
  together leave none.
- Two adds can both take the last seat, or add the same person twice. The
  post-insert check (rows oldest first, then by id) removes the later row only
  when both rows are in before the later check reads. A clock skew can still
  leave both.
- Two invitations to one address can both stay, under the same condition.
- Two team deletions can both see two teams and leave none.
- An invitation into a team can be written after another process deleted that
  team. better-auth then refuses to accept it, because the team is missing.

Closing these needs the datastore: a unique `(organizationId, userId)` on
`member`, a partial unique index on pending invitations, or a row lock on the
organization for each check and write. The tables are better-auth's
organization plugin schema, and this package does not own them.

## Rejected

- **Refusing cascades on adapters without real transactions.** The ordering
  already makes a retry finish the job. Refusing would stop organization
  deletion on every adapter that has transactions off by default.
- **Reporting an after-hook failure in the result.** None of these functions
  returns anything a caller acts on, and none of the admin RPCs has a channel
  for a partial success. A log line is the honest minimum until a hook needs
  guaranteed delivery.
