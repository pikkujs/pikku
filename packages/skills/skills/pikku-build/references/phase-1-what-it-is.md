# Phase 1 — What the app is (§1, §1a)

Part of the app workflow (`app.md` is the index and the rules that hold throughout). Work through it before any code.

## 1. One more round of questions — then stop asking

Ask **three to five** questions that actually change the schema or the screens,
in one message. Then stop; do not interview the user.

- **Who uses it — who are the distinct kinds of people?** Ask this however small
  the app is. The answer becomes §3's virtual users and roles, and you build only the
  roles they name.
- **What are the two or three core objects?**
- **What is the main thing someone does on their first visit?** This answer
  becomes the second changeset, not the tenth.
- **One app or several?** Separate apps on separate hosts, or one app with paths.
  Cheap to answer now, expensive after the routes exist.
- **What should it look like?** The template ships one theme — "Neutral", a
  deliberately unopinionated monochrome scaffold — and **nothing in the
  open-source toolchain will ever replace it for you.** Accept any of: keep
  Neutral (fine for an internal tool, but say so out loud); a direction in words;
  a reference (brand guide, screenshots, a site whose register they want); or
  their own design agent/prompt, whose output you take as the direction.
- **Do they want to see the screens before you build them?** Offer it here, in
  this same round, with yes marked recommended, in the words of
  the design reference (see SKILL.md) — "a picture of the main screens so you can say 'yes,
  like that' or 'no, move this'", never "mock" or "wireframe". Behind it is one
  HTML page mocking the main screens, a few minutes of work. On a yes, or no
  answer at all, the design reference (see SKILL.md) owns what to make and what it then binds — the
  approved page becomes source of truth for the screens, and the theme is written
  before it so what they approve is what ships. Only an explicit no skips it.
- **May I write test records into the system it talks to?** Ask only when the
  app reads a live system through an addon (an ERP, a CRM) and a changeset needs
  data that isn't there yet: an unpaid invoice, a closed ticket. Say what you
  would create and that it will be marked "Test". A no means building those
  screens against their empty states.
- **What language should the app speak, and what language does the team work
  in?** Two answers, not one — see §1a, which is where they go. Ask only if the
  request is not obviously English; a brief written in English about an English
  product answers both.

Skip anything you can decide yourself. If nobody answers, assume one app with
paths, the roles implied by the request, Neutral, English — and say so.

## 1a. Three languages, and you must not collapse them

A brief saying "the entire UI is German" is about **one** of these. Getting this
wrong has already shipped a project that can never add a second language, so
settle all three explicitly before you write code.

| Axis            | What it covers                                                                                                                      | Where it goes                                                                        |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **Identifiers** | Function, component, type, variable and file names. Database tables and columns. Commit messages.                                   | Nowhere — **always English**, no setting, not negotiable                             |
| **Meta**        | `description` on functions and steps, `name`/`title` on features and scenarios, step `template`, role and virtual user descriptions | `metaLocale` in `pikku.config.json`, default `en`                                    |
| **Product UI**  | Every string the app shows a user                                                                                                   | `messages/<locale>.json`, and `defaultLocale` for what a first-time visitor opens in |

**Identifiers are English.** The product's market does not change this and
neither does `metaLocale`. Identifiers are the surface the generated `#pikku/*`
clients, `pikku info`, the typed RPC map and the Kysely types all bind to, and
unlike a string an identifier cannot be translated later — renaming one is a
migration. A German practice management tool gets `getWorklist`, `case`,
`event`, not `getUebersicht`, `vorgang`, `ereignis`.

**Meta follows `metaLocale`.** Write the team's answer into `pikku.config.json` in
this phase, before there is any meta to be wrong:

```json
{ "metaLocale": "de" }
```

Meta is the one part of a project that is read back by a human, so a team
working in German reads their own functions, features and scenario reports in
German. Default `en` and do not ask when the
project is obviously English. **On every later run, read this field first and
author descriptions, titles and step templates in it** — a project whose
`metaLocale` you ignored reports half in one language and half in another.

**Product UI is the message catalogue.** `messages/<locale>.json` via
`pikku-i18n`, with `defaultLocale` deciding what a visitor opens in.
`baseLocale` in `project.inlang/settings.json` **stays `en`**: it names the
message source, the catalogue every other language is cloned from, so a project
that repoints it has nothing to translate from and `--add-locale` is broken
forever.

A German medical portal, correctly:

```jsonc
// project.inlang/settings.json
{ "baseLocale": "en", "locales": ["en", "de"] }
// apps/app/src/i18n/active.json
{ "defaultLocale": "de" }
// pikku.config.json
{ "metaLocale": "de" }
```

Say the two non-obvious answers back to the person — neither is
discoverable from code.
