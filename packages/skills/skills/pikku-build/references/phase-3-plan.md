# Phase 3 — The order (§5)

Part of the app workflow (`app.md` is the index and the rules that hold throughout). Decide what is built, and in what order.

## 5. Order the work

Split the app into changes. A change is:

- **One commit's worth.** "The owner sees this month's arrears" is a change,
  or a few. "Add the database schema" is not; it is a step inside one.
- **It ends in something a person can do**, in a browser, signed in as a named
  virtual user. If you cannot say what they see when it is done, it is an open
  question, not a change.

If §1's screen mock was made — approved, or drawn because nobody answered —
every screen on that page belongs to some change, and a screen no change builds
is a hole in this plan.

How they group into changesets, in order:

1. **The spine first.** The one object everything else hangs off, and the screen
   that proves the app exists at all.
2. **Then the loop the user named as "the main thing someone does on their first
   visit."** That answer from §1 is the second changeset, not the tenth.
3. **Then each audience's own surface**, one at a time. With two apps, finish one
   app's spine before starting the other's — a half-built app in each is worse
   than one working app.
4. **Refusals ride along with the changeset that creates the thing being
   refused**, never as a "permissions" changeset at the end.

**One approval, then build to the end.** Show the picture of the screens and
the changes together, in one message, as the plan. That is the only approval you
ask for. Once they approve it, or don't answer, build each changeset in order.
Post one line as each is done, and carry on. Stop only for what is
theirs to decide: a credential you don't have, spending money, posting in public,
deleting or overwriting their data, or a finding that changes the plan.
