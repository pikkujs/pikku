---
name: pikku-changes
description: >-
  Work a changes queue the builder hands over (circled items from the running app): `pikku changes`, #number. Only for that queue, never for a request typed in chat. Not git diffs or changelogs.
---

# Working a changes queue

**If the request is a brief to plan (an app or feature to build), your whole job is one
`pikku changes file --plan artifacts/plan.json`, then one closing message listing what you filed. A brief that names an
existing site comes with the site study first: its capture and notes (`pikku-site-archaeology`) are part of this turn,
and when the study finds the site's own sub-domains or sibling apps, or payments the site takes, its one question about
them comes before the file.
Do not claim, plan, build or mark anything done; that is the next agents' work, and doing it here breaks their plan.**

Someone walked the deployed app and circled things. Each item is their words, a
screenshot of what they saw, and the elements the circle enclosed. You have the repo.
Empty the queue without making them regret filing.

Run every command from the checkout. The queue lives in it (`.git/pikku-changes.json`, shared by every
worktree). `--json` works on all of them. Items are addressed as `2`, `#2` or their uuid.

**Launched by `pikku changes next`?** `pikku changes next` picks one agent: a merge conflict or a changeset with no plan
goes back to a changes agent; open changes go to a changes agent; a pikku version bump goes to an
upgrade agent, and knowledge no change builds yet (`pikku knowledge gaps`) to a knowledge agent — both
of those only file changes. A change filed for a gap ends its body with the gap's `Knowledge:` line.
As a changes agent, your work file already lists every open change. Skip the loop below,
group them into changesets, and take one: claim it, build it, mark its items done, stop. `pikku changes next --loop`
starts a fresh agent for the next one, so nothing you hold in context carries over — whatever the next
changeset needs to know goes in a commit or a `reply`.

## Filing a plan from a brief

**A brief that names an existing site** (to clone, rebuild or convert it): read the `pikku-site-archaeology` skill first, and plan from
its notes, as that skill's planning reference says. For any other brief, file from the brief alone.
Do not read the project, other skills or the knowledge notes first: the plan
says what each piece does for the person, and the agent that builds it reads the code. Write the whole
plan as one JSON file and file it in one call: `pikku changes file --plan artifacts/plan.json` (`--plan -` reads stdin).

Each change is one a person could check, and its body says what they see or do when it is done
("Done when you can ..."). Plan in verticals: the first change is the data, and declares the
signatures (name, input, output) of every function the screens call as `mock: true` with a few
`.mocks/` records (pikku-build skill, mocks reference). Every later change depends on it; screens
(`frontend`) and real function bodies (`build`) then run side by side. `emails` is only for sending a message.

```json
[
  {
    "ref": "data",
    "title": "Recipes and their ingredients are kept",
    "specialist": "build",
    "dependsOn": [],
    "body": "Store recipes (title, steps, servings) and ingredients. Declare listRecipes and saveRecipe with mock: true and three .mocks/ recipes. Done when you can list the mocked recipes."
  },
  {
    "ref": "list",
    "title": "The recipe box page",
    "specialist": "frontend",
    "dependsOn": ["data"],
    "body": "A page listing each recipe with its servings, and a form to add one. Done when you can add a recipe and see it in the list."
  },
  {
    "ref": "save",
    "title": "Recipes are saved for real",
    "specialist": "build",
    "dependsOn": ["data"],
    "body": "Build listRecipes and saveRecipe on the database. Decision: no sharing yet. Done when a saved recipe is still there after a reload."
  }
]
```

**Records the owner or staff edit after launch use the collection backend**, not hand-written admin functions. The data change
declares their tables in `db/tables.ts` (`defineTables`) and a collection for each in `db/collections.ts` (`defineCollections`);
`pikku all` generates the functions that list, read and write them, so those get no signature, `mock: true` or `.mocks/`.
No collection screens ship yet: a `frontend` change still builds the `/admin` pages, which call the generated functions. A
public form's submit function is still hand-written. Plan within these limits:

- Create and delete are off unless a collection turns them on, and only the fields it lists for editing can change.
  Visitor submissions are a collection with the submitted columns read-only and no create.
- A field is one column: text, long or rich (Markdown) text, a choice from a fixed list, yes/no, number, date or time,
  email, URL, money (whole minor units with a currency), image, or a relation to another collection. No JSON columns,
  other file uploads or many-to-many fields.
- So a list inside a record (price tiers, several dates or links, gallery pictures) is a table of its own with a relation
  to that record: the data change names it and its columns. Never an array, JSON or several values packed into one text
  field.
- Each table has a single-column primary key. In the app's own tables, a record cannot be deletable here if deleting it
  would cascade to, or clear, other rows.
- An addon's table is edited only through a collection the addon publishes: the app can switch its operations and actions
  off and add checks, nothing more, and it has no image or relation fields.
- It needs Better Auth and the scope tables: whoever uses `/admin` is granted the collections' `collections:` scopes. Keep the
  whole `collections` scope out of system roles.
- SQLite and Postgres only. The project already has its database (`packages/functions/db/<engine>/`): a plan never
  picks one.

The command checks the plan and, if it refuses, names every problem: fix those and run it again.
There is no field for questions: where you are unsure, write "Decision: ..." in the body. When it
prints that filing is complete, stop: do not `claim`, `plan`, build or mark anything `done`.

## Building a whole app through the queue

`pikku knowledge gaps` lists the notes no change builds yet (`uncovered`, `changed` and `partial`). File each
as one or more changes, and end every body with the gap's `Knowledge:` line. A `removed` or `deleted` gap is a
disagreement about something already built: settle it as `pikku-knowledge` says before filing anything. The `pikku-build` skill's app workflow says what a change
is and in which order changesets go. Show the plan once for approval, then
`pikku changes next --exec <harness> --loop` hands each changeset to a fresh agent, merges it and moves on.

What the queue adds to building a changeset with `pikku-build`:

- Say in the `done --note` which screens you looked at and what that made you change.
- An approved plan counts as asking for the wires it names, even where `capabilities.<type>` is still `false`.
- Every scenario the plan names is written, and `pikku knowledge plan progress` is clean before the last
  change is `done`. What it calls MISSING is built, or deferred with a reason. What it calls a PROBLEM
  exists but does not do what was planned: fix the app, never defer it and never edit the plan to match.

Before shipping an app built this way, `pikku knowledge validate` passes, `pikku knowledge gaps` lists
nothing, and every plan under `knowledge/plans/` passes `plan progress`.

## The loop

**Never poll.** No `sleep` loops, no repeated `list`, no re-running `show` to see if
something changed. `wait` does the waiting and exits only when there is work.

1. Start `wait` as a **background** command, and stop there until it exits:

   ```bash
   pikku changes wait --claim --claimed-by claude-code
   ```

   It waits out the grace window (a just-filed item is held about a minute so a batch
   being typed arrives together), claims what is ready as one group, prints it, and
   exits. It also wakes when someone answers a question you asked under that
   `--claimed-by`. It checks every `--interval` seconds.

2. When it exits, read the exit code:

   | code | meaning                                   | do                            |
   | ---- | ----------------------------------------- | ----------------------------- |
   | 0    | work printed (claimed, and/or `Answered`) | work it, then step 3          |
   | 2    | `--timeout`/`--once` found nothing        | stop, or restart `wait`       |
   | 3    | auth refused                              | relay the CLI's message; stop |
   | 1    | anything else                             | report the message; stop      |

3. For each item: `show` → fix → commit → `done`; or `ask` and move on; or `reply`
   saying why you are leaving it. Then start `wait` again, in the background.

Without `--claim` it only reports what is claimable; claim it yourself:

```bash
pikku changes claim --change-ids 3,4 --title "Checkout pass" --claimed-by claude-code
```

A `claim` refused with a 409 says per item why — held for the filer, inside another
group's lease, done — and when a held or leased item is **claimable at** (a local
`HH:MM`; `list` and `show` print the same). An item inside someone else's live lease
cannot be taken. For held items, run `wait --claim` rather than retrying. The lease is 30 minutes
(`--lease-minutes`); an abandoned claim returns to the queue by itself.

## The board

Every change sits in one column: backlog, ready, in progress, needs answer, done.
`list` prints them left to right with counts (`--include-done` adds done). A claim is
not a column: it lives on the changeset's lease, so a change still in progress whose
lease lapsed shows as `abandoned`, and `next` and `wait` pick it up again.

`claim`, `wait` and `next` never take a backlog change; `claim` on one is refused
with a 409. Move it first, and only when the person asked for it to be worked:

```bash
pikku changes ready 5        # backlog → ready
pikku changes backlog 5      # shelve it again
pikku changes start 3 4      # ready → in progress, the work has begun
```

The backlog lives in the local queue only; a project whose changes are in Pikku
Studio Cloud refuses `backlog`, `ready` and `file --backlog`.

## Changesets

Group related items into changesets and claim each one as a group, saying which tables it touches —
the entity notes' `resource:` lines name them:

```bash
pikku changes claim --change-ids 1,3 --title "Waitlist" --claimed-by pi --creates waitlist --reads booking
```

The claim says whether the changeset needs a plan, and why: one that creates or alters a table, or
has many changes, always does; anything else goes to the judge configured with
`PIKKU_PLAN_JUDGE_URL` (any endpoint answering `{verdict, reason}` to `{question, context}`), and a
judge that fails says plan. With no judge configured only the fixed rules apply. `--needs-plan
true|false` overrides all of it.

A planned changeset is planned before any code, with the pikku-architect skill:
`pikku knowledge plan set <groupId> <file>` writes `knowledge/plans/<groupId>.plan.json`; commit it on
the changeset's branch. `done` refuses the first change until the plan reads and the last until
`pikku knowledge plan progress <groupId>` is clean, and `pikku changes next` will not merge a planned
changeset whose branch has no plan.

Build each changeset on its own branch, `changeset/<slug>`, cut from the branch you started on, one
commit per item (see Committing), and mark each item `done`. Launched by `pikku changes next`, stop there:
it merges finished changesets itself, as one `--no-ff` commit with a `Changeset:` trailer, and if the
merge conflicts it hands that back to an agent to resolve on the changeset's branch. Working by hand,
merge it yourself from the branch it goes into:

```bash
pikku changes merge --group-id <id>
```

Never `git merge` a changeset branch yourself — a fast-forward leaves no changeset commit, and
`changes merge` refuses a branch that is already in.

Changesets that create or alter tables go one at a time; one that reads a table waits for the
changeset creating it; the rest can run side by side. On the local queue, `claim` refuses a changeset
that would break that order, and `done` refuses a commit that adds a migration under `db/` when its
changeset declared no `--creates`/`--alters`.

When other agents are working changesets at the same time (your work says so), claim with
`--worktree`: it creates `changeset/<slug>` in its own checkout beside the repo and prints the path.
Build and commit there and run `done` there; the merge removes the worktree. If the claim is refused
because of a running changeset, claim one that does not clash, or stop.

## Reading an item

`pikku changes show 3` gives, most trustworthy first:

1. **Their words.** The title and body are the requirement. Everything else is evidence.
2. **The screenshot.** What they saw, at their width, with their data. When the other
   addresses disagree with the picture, the picture is right.
3. **The circled elements**: a testid (greps straight to a component, it is the i18n
   key), a source anchor, a CSS path.
4. **The source anchor**, `src/routes/app.orders.tsx:42 as of a91c4e2`, is where the JSX
   was at _that_ commit. Find today's equivalent; never edit line 42 because it said 42.

## When to ask

Ask when the item admits more than one reasonable implementation and you would be
picking for them — "make the total stand out" (bigger? bolder? moved?), anything that
changes stored data, what an existing user sees, or what something costs. Do not ask
what the item already says, or implementation choices that are yours.

One decision, in their vocabulary, with the choices as `--option` flags — each becomes
a button. Include "hold until I check" when it is real. Batch questions per group.

```bash
pikku changes ask --change-id 3 --question "Make the total stand out — which way?" \
  --option "Bigger" --option "Move it above the delivery line" --author-name claude-code
```

Then **park it** and move on. The answer wakes `wait` (same `--claimed-by`); it prints
under `Answered`, and `show` has the reply.

If the answer is visual and you can build it, build each variant, screenshot all of
them in one pass at one width (baseline included), and attach them — the panel turns
`--kind option` shots into a pick-one:

```bash
pikku changes shot --change-id 3 --label "Bigger" --kind option --image a.png
```

`--kind evidence` is a picture that proves something, shown inline.

## Project questions

A question the capture cannot answer and only the site owner can (payment provider,
who reads sensitive answers, whether to build a member area) is a project question,
not an `ask` on one item. File it once; never write it as "Open question: ..." in a body.

```bash
pikku changes question list                      # check first: do not file it twice
pikku changes question add --text "Which payment provider takes cards?" \
  --recommended "Stripe" --option Stripe --option Mollie --waits-on 3
```

- **Always give `--recommended`**: the answer you would build on. A change is held back
  only while a question it waits on is open _and_ has no recommended answer, so with one
  you carry on. In a plan, list question ids in a change's `waitsOn`.
- When you build on a recommended answer, cite the id in the note:
  `pikku changes done 3 --note "built on question payment-provider (recommended: Stripe)"`.
- `show` lists the questions a change waits on, with the answer or `open`.
- Only a person answers, in Studio. `pikku changes question answer` refuses; never
  answer for them or put a guess in as the answer.

## Replying without asking

`ask` is for a decision you need from them: it parks the item as needing an answer.
`done` closes it. Everything else you have to say goes in a `reply`, which leaves the
item's status exactly where it was:

- you are not doing it, and why ("the copy comes from the CMS, not the app");
- it is blocked on something that is not a question ("needs STRIPE_KEY set on the stage");
- you could not reproduce it — attach what you saw.

```bash
pikku changes reply 3 --message "Cannot reproduce on develop @ a91c4e2 — this is what I see." \
  --image seen.png --image-label "develop @ a91c4e2" --author-name claude-code
```

Never `ask` a question you do not need answered just to leave a note, and never
`done --note` an item you did not do — both tell the filer the wrong thing.

## Committing

One item, one commit — `done` records one sha, and that is what a human reverts. The
subject carries the short id; the uuid goes in a trailer:

```
fix(booking): #7 stop the date picker closing on the first click

Change-Id: 0f3c8a12-9b44-4d2e-8f01-27c6a1d9e5b3
```

Scope names the screen they were looking at, not the file you edited.

## Finishing

```bash
pikku changes done --change-id 7 --note "What you did, for whoever reads the thread"
```

Branch and commit default to the checkout you are in — run it there, never type a sha. `done` finds
the item's commit by its `Change-Id` trailer, so close items in any order.
An item you decided not to do is not `done`: `reply` with why and leave it for a
human to dismiss.

A project with a reference to compare against has an extra gate before `done`: see the end of the `pikku-site-clone` skill.
