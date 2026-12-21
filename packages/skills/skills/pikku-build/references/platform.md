# Build a platform showcase on Pikku

## Contents

- What "platform" means here
- Choosing surfaces — during app workflow §5 (planning)
- The surfaces
- Coverage — where the bar is higher than the base workflow
- The full gate
- Deploy
- Reference

**This file is a delta: it adds to the app workflow, which stays the base and is
followed in full.** Everything there applies: knowledge base first, virtual users and roles,
changes grouped into changesets, planned then built one at a time, scenarios, design pass, deploy
gates, deploy-readiness. This file adds the surfaces that turn an app into a
demonstration of the platform, and says where each one slots into that workflow.

Do not blend the two into one plan —
the phases below hang off its phases by number.

## What "platform" means here

Breadth is the deliverable. A showcase that does one thing beautifully has
failed; a showcase where every surface is a stub has also failed. The bar for
each surface below: **it does something the app genuinely needs, and a scenario
proves it.** A cron job that logs "tick" is not a schedule — it is a comment.

Each surface is reported at the person's level (SKILL.md, "Who you are talking
to"): a non-technical person hears about the workflow or the agent, never the
queue, scheduler or wire behind it.

Budget the extra surfaces at one changeset each. They are not free, and a
half-wired workflow engine is worse than no workflow engine.

## Choosing surfaces — during app workflow §5 (planning)

When you file the work, each surface below becomes its own changeset, ordered
after the spine it depends on.

**Five are required, and if the domain does not motivate them you chose the
wrong domain:** workflows, schedules, queues, an AI agent, and realtime. They are
what "platform" means here, and a showcase missing one of them is a showcase of
something else. Pick a domain that needs all five — that choice is yours to make
at §1, and it is much cheaper than contriving a use later.

The rest — MCP, triggers and webhooks, extra locales, contract versioning,
addons — are chosen on merit. Write the motivation into the note. If you cannot
name what one of _those_ is for in this app, drop it and say why in
`knowledge/decisions/`: a documented omission is a stronger showcase than a
contrived inclusion.

What is never acceptable is a required surface present as a stub. A cron job
that logs `tick` does not become a schedule by existing, and it is worse than
the documented omission because it claims to be finished.

Most surfaces are switched on by the CLI rather than hand-wired:

```sh
bunx --bun pikku enable workflow      # HTTP routes for exposed workflows
bunx --bun pikku enable ai            # private accounting with @pikku/addon-ai
bunx --bun pikku enable agent         # public agent endpoints
bunx --bun pikku enable events        # compatibility file only, see Realtime below
bunx --bun pikku enable mesh-rpc      # mesh RPC queue worker + HTTP endpoint
bunx --bun pikku enable webhook       # outgoing webhook delivery queue worker
bunx --bun pikku enable scenarios     # scenario instrumentation
bunx --bun pikku enable rpc           # public RPC endpoint
```

Check existing scaffold settings and run only the commands that the app needs.
Regenerate with `pikku all` and exercise the resulting behaviour.

## The surfaces

Each has an installed skill that is authoritative on its API. Read it before
writing the wiring; this section says what the surface is _for_ and how to prove
it, not how to call it.

### Workflows — `pikku-workflow`

The one that most changes how an app is built. A workflow is a durable,
resumable, multi-step process — approval chains, onboarding, anything that waits
on a human or a timer and must survive a restart.

- **Motivation test:** is there a process here with more than one step and a
  gap in the middle? If every operation completes in one request, you do not need
  workflows and forcing one is noise.
- **Prove it:** a scenario that starts the workflow, advances it as a second
  virtual user, and asserts the end state. `pikku-react` covers driving it
  from the UI.
- Three workflows ship with the template. Read them before writing yours.

### Schedules — `pikku-wiring`

Recurring work: a nightly rollup, a reminder sweep, an expiry pass.

- **Motivation test:** something in the domain becomes true with the passage of
  time rather than a user action. Rent falls due. A trial ends. A report is
  monthly.
- **Prove it:** invoke the scheduled function directly in a scenario and assert
  its effect. Do not test by waiting.

### Queues — `pikku-wiring`

Work that must happen but not now, and may retry: email fan-out, image
processing, third-party calls that fail.

- **Motivation test:** an operation the user should not wait for, or one that
  fails in ways worth retrying.
- **Prove it:** enqueue in one scenario step, assert the effect in a `then`.

### An AI agent — `pikku-agent`

The template ships agent wiring and `@ai-sdk/openai`. An agent that answers
questions over the app's own data is the showcase; a general chatbot is not.

- **Give it real tools** — your own exposed RPCs, so it answers from the
  database rather than from the model. `pikku all --strict-meta` fails a tool
  with no description, which is the quality gate here: an undescribed tool is
  offered to the model under its bare name and it will misuse it.
- **Gate it.** `getAgentThreads` ships exposed and sessionless — PKU574 flags it.
  Deciding who may reach the agent is part of building it.
- **Prove it** with a scenario that asks something only the database knows.
- Needs a model key. Read it through the injected `secrets` service with a
  matching `defineSecret`, never `process.env`, or deploy has nothing to
  provision (PKU951).

### Realtime and events — `pikku-wiring`

Use a `pikkuSubscribeFunc` to decide which topic the caller can follow.
Wire it to an SSE route or a channel action and regenerate the typed client.
The events scaffold alone provides no route.

- **Motivation test:** two people looking at the same thing at the same time, or
  a long operation whose progress matters.
- **Prove it:** a browser scenario is the only honest proof — assert the second
  virtual user's screen changed without a reload.

### MCP — `pikku-wiring`

Exposes functions as Model Context Protocol tools, so an outside agent can drive
the app. Cheap once functions exist, and a genuine differentiator to show.

### Triggers and webhooks — `pikku-wiring`, `pikku enable webhook`

Inbound triggers and outgoing webhook delivery. This is where `wireHTTP` is
correct rather than a smell: a third-party caller needs a real REST shape.

### Locales — `pikku-i18n`

The app workflow already requires every string to be a key. **Here, ship three
locales, and make one of them RTL** (`pikku-i18n`). Two LTR locales prove the
plumbing; an RTL one proves the layout, and it will find real bugs — mirrored
icons, hardcoded `marginLeft`, a nav that opens on the wrong side.

Adding a language means adding a locale file. If it means touching components,
that is the finding.

`baseLocale` stays `en` through all of this — it names the message source that
every added locale is cloned from, so three locales is `locales: ["en", …]` and
never a repointed base. Shipping locales is also not a reason for anything in
the code to stop being English: identifiers are English in every project, and
the language of `description`/`title`/`template` is `metaLocale` in
`pikku.config.json`. The app workflow's §1a covers it.

### Emails — `pikku-emails`, `pikku-react-email`

React components in `packages/emails`, rendered and sent through the injected `email`
service, localised like every other string. The base workflow asks for one; **a showcase
sends three** — a welcome, a transactional confirmation, and one sent from a
schedule or queue rather than a request, because that is the interesting path.

### Contract versioning — `pikku-meta`

```sh
bunx --bun pikku versions init
```

The CLI suggests this on every run of a project without it. Versioning a function
contract, then changing it, is a short changeset that shows something no
scaffold demonstrates on its own. `pikku release` derives the release version by
comparing this build's surface against the last release, then ships it.

### Addons — `pikku-addon`

`pikku new addon` scaffolds a publishable addon package. Worth one changeset if
the domain has a piece that genuinely belongs to no single app.

## Coverage — where the bar is higher than the base workflow

The app workflow's §7a already has the mechanics and the per-changeset habit:
run the server instrumented, run the scenarios against it, read
`coverage/scenario-coverage.json`, and triage every gap as a missing scenario, a
function that should not exist, or a documented deferral. Do all of that here.

Two things change in a showcase:

- **Every surface you enabled has to appear in the coverage, not just every
  function.** A workflow, a schedule, a queue worker and an agent each run on
  their own path; a green scenario suite that never advances the workflow past
  step one is the difference between "the platform does workflows" and "there is
  a workflow file in this repo". Check the surfaces by name, because a coverage
  percentage in the nineties hides an entire unexercised surface comfortably.
- **The number is part of the deliverable.** A showcase is read as evidence, so
  publish the figure alongside it. An unreported number invites the reader to
  assume the worst, and in a demo repo they are usually right to.

## The full gate

Everything in the app workflow's §9, plus the checks a showcase should be able to
survive:

```sh
bunx --bun pikku all --tsc-summary --fail-on-warn --strict-meta
bunx --bun pikku all --security --fail-on-error
bunx --bun pikku validate
bunx --bun pikku knowledge validate
bunx --bun pikku audit
bunx --bun pikku scenario run local --spawn --coverage
bunx --bun pikku scenario run local --spawn --run browser
```

- `--strict-meta` fails an agent tool with no description, a `pikkuPermission`
  that never uses its data (PKU586), and a `wireGateway` whose `platform` has no
  `gateways` setup in any `definePlugin` (PKU372), a `wireTrigger` no source
  fires (PKU374), a wired trigger with no `description` (PKU376), a webhook
  source with no `triggerSources` entry (PKU377), and a `keys` step naming a
  secret that is neither declared nor the source's credential (PKU378).
- `--security` runs the data-classification lint over function return types,
  catching a `Pii`/`Secret` field leaking through an exposed function. Expensive;
  worth it here.
- `pikku audit` reports dependency advisories (`--outdated` adds available
  updates) into `.pikku/audit.json`.

## Deploy

The app workflow's §9 covers the open-source paths (`--provider standalone`,
`cloudflare`, `aws`). One thing specific to this mode: **the extra surfaces are
extra deploy units.** Workflow workers, queue workers, schedules and the events
channel each appear in `pikku deploy plan` as their own entries. Read the plan
before applying — that list is also the clearest inventory of what you actually
built.

## Reference

- Base workflow: the app workflow, which this file adds to
- Per-surface skills: `pikku-workflow`, `pikku-wiring`, `pikku-agent`,
  `pikku-i18n`, `pikku-emails`, `pikku-react-email`,
  `pikku-meta`, `pikku-addon`, `pikku-auth`, `pikku-services`
