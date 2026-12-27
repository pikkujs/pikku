# Build a product on open-source Pikku

You have a scaffolded project with skills installed. This skill owns everything
from here: no hosted account, no card, no hosted build — while keeping the
project shaped so a hosting platform can adopt it later with zero rework.

**Five phases, and you do not skip ahead.** This file is the index: read it,
then open each phase file when you reach that phase, not before. Section
numbers (§1-§9) are stable and are cited elsewhere as "app §N".

| Phase                                             | Sections                                                          | Read                                    |
| ------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------- |
| 1. What the app is: settle it before any code     | §1 questions, §1a three languages                                 | `references/phase-1-what-it-is.md`      |
| 2. Who it is for: virtual users, roles, frontends | §3 people, §4 apps                                                | `references/phase-2-people-and-apps.md` |
| 3. The order: the work in dependency order        | §5 order                                                          | `references/phase-3-plan.md`            |
| 4. Build, one changeset at a time                 | §6 build                                                          | `references/phase-4-build.md`           |
| 5. Prove it, make it look designed, ship it       | §7 scenarios, §7a coverage, §8 look and theme (§8a, §8b), §9 ship | `references/phase-5-prove-and-ship.md`  |

A changeset is a few changes that belong together and are built, proven and merged as one.

Work through them in order rather than searching. Each changeset repeats
§6-§7a; §8 and §9 run when every feature is built (design is read before the first
screen, though — see below).

## Agent Operating Procedure

For frontend-only projects, use the frontend's build and browser checks.
Apply the server-specific steps below only when a backend exists or a change
calls for one. Keep all existing checks in place.

1. Discover before editing. Run `pikku info functions --verbose --silent` and
   read `AGENTS.md` before your first change. Read `metaLocale` in
   `pikku.config.json` too: it is the language every `description`, `title` and
   step `template` you write must be in (§1a). Identifiers stay English whatever
   it says.
2. Make the smallest source change that satisfies the task. Keep generated files
   generated — never hand-edit `.pikku/`, `*.gen.*`, or the SDK.
3. Validate with `pikku check`.
4. If validation fails, fix the source cause and rerun. Do not paper over
   generated errors by editing generated files.
5. Report what the app does now, in plain words.

## Rules that hold in every phase

- **Identifiers are always English**; meta follows `metaLocale`; product UI strings are
  translation keys (§1a, §6).
- **Permissions live in a function's `permissions` field**, never in its body or in a frontend (§4, §6).
- **No `process.env` inside a function**; secrets go through `defineSecret` and the injected `secrets` service (§6, §9).
- **Generated files stay generated** — never hand-edit `.pikku/`, `*.gen.*`, or the SDK.
- **Every changeset ends proven**: a passing scenario including its refusals (§7), screens looked at (§6), functions covered (§7a).
- **One approval, then build to the end** (§5). Stop only for what is theirs to decide.

## Reference

Read these when the section that names them comes up, not up front. SKILL.md
says when to open each one:

- multi-app — adding a second frontend (§4), at the changeset that needs it
- scenarios — writing journeys that stay proven (§7, §7a)
- design — committing to a design direction, and how to tell whether the
  screens realise it. Read BEFORE the first screen (§6), not at §8
- theming — authoring the theme (§8a)
- ship — deploying, and the deploy-readiness contract (§9)
- Sibling skills: `pikku-auth` (§3),
  `pikku-scenario` (§7, §7a), and `pikku-deploy` (§9)
- Project conventions written by the template: `AGENTS.md`
- Doing less than this: the quick reference. Doing more: the platform reference (both in SKILL.md).
