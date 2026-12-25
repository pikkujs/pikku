# Translated meta: `i18n/<locale>.json`

The text you write in code — a function's `title` and `description`, a
secret's `displayName`, a workflow step's name — is the meta's base language
(`metaLocale` in `pikku.config.json`, English by default). Nothing about that
changes. To show it in another language, add an override catalog next to
`package.json`:

```
i18n/
  de.json         # German overrides
  de-AT.json      # Austrian German, only where it differs from de (name it with the canonical tag: de-AT, not de-at)
  de.lock.json    # optional: which English each translation was made from
```

A catalog is nested kind → id → property, with plain `{name}` placeholders:

```json
{
  "function": {
    "getUser": {
      "title": "Benutzer abrufen",
      "description": "Liest den Benutzer {userId}"
    }
  },
  "secret": { "SLACK_CREDENTIALS": { "description": "Das Bot-Token" } },
  "scope": {
    "billing": {
      "displayName": "Abrechnung",
      "scopes": { "read": { "description": "Rechnungen lesen" } }
    }
  },
  "flag": { "beta": { "description": "Der Beta-Arbeitsbereich" } },
  "workflow": {
    "projectStart": {
      "title": "Projektstart",
      "node": { "Make the project": "Projekt anlegen" }
    }
  },
  "addon": {
    "greeter": { "function": { "wave": { "title": "Hallo sagen" } } }
  }
}
```

Translate as much or as little as you like: anything left out shows the text
from code.

## What can be translated

| Kind                                          | Id                                      | Properties                                                                               |
| --------------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------- |
| `function`                                    | function id                             | `title`, `summary`, `description`                                                        |
| `trigger`, `messaging`                        | wiring name                             | `title`, `summary`, `description`                                                        |
| `workflow`                                    | workflow name                           | `title`, `summary`, `description`, and `node` → `{ "<step name>": "…" }` for named steps |
| `node`                                        | node name (add-ons)                     | `displayName`, `category`, `description`                                                 |
| `secret`, `variable`, `credential`, `keypair` | name                                    | `displayName`, `description`                                                             |
| `scope`                                       | root                                    | `displayName`, `description`, and `scopes` → child → the same                            |
| `role`                                        | role name                               | `displayName`, `description`                                                             |
| `flag`                                        | flag name                               | `description`                                                                            |
| `addon`                                       | the namespace you wired an add-on under | that add-on's text, in the same shape (apps only)                                        |

Only properties that have text in code can be overridden. Agent instructions
and MCP tool text are read by models and stay in the base language. A
workflow's control-flow nodes (`step_1`, …) have no text and cannot be
translated; a graph workflow's function nodes are addressed by their node id
(for a DSL step the node id is the step name); a dynamic step name (a template literal) cannot be addressed.

## What `pikku all` checks

`pikku all` checks every catalog against the meta it just generated, then
writes it to `.pikku/i18n/<locale>.json` (an add-on: `.pikku/addon/i18n/`,
which `pikku dist` ships in `dist/`).

|                    |                                                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **PKU379** (fails) | an override of something that does not exist — a typo, a renamed or deleted function, a property with no text. The message names the nearest real path.                                                      |
| **PKU380** (fails) | the translation's `{name}` placeholders differ from the text in code.                                                                                                                                        |
| **PKU382** (fails) | the catalog is not valid: not JSON, a value that is not a string or is empty, a file not named for a locale in its canonical form, an `addon` branch inside an add-on, or a catalog for `metaLocale` itself. |
| **PKU381** (warns) | `i18n/<locale>.lock.json` says the translation was made from different text than the code has now.                                                                                                           |
| **PKU383** (warns) | an add-on has `i18n/` but its package.json `files` does not list it.                                                                                                                                         |

A missing translation is never an error.

The lock file is optional. Each entry is keyed by the dotted path and records a
short hash of the text the translation was made from:

```json
{ "function.getUser.title": { "en": "1f2e3d4c5b6a", "by": "human" } }
```

## Reading translated meta

The meta service's text getters take an optional locale:

```ts
const functions = await metaService.getFunctionsMeta({ locale: 'de-AT' })
```

Each property falls back separately: `de-AT`, then `de`, then the text in code.
For an add-on's text the app's own `addon.<namespace>` override wins, then the
add-on's own catalog, then its text in code. Without a locale every getter
returns exactly what it returned before, so OpenAPI, MCP, agents and the console
are unaffected.

A translated step name is put on the node's `displayName`; `stepName` stays the
step's identity, so show `displayName ?? stepName`.

`metaService.getMetaOverrides('de')` returns the whole merged tree, including
each add-on's text under `addon.<namespace>`. The helpers behind it live in the
unpinned `@pikku/core/internal/i18n`, which is for Pikku's own packages and not
part of the API.

## Add-ons

An add-on translates its own text at the top level of its `i18n/<locale>.json`
and lists `i18n` in package.json `files` (new add-on scaffolds already do). An
app that wants different wording overrides it under
`addon.<namespace>`, which `pikku all` checks against the add-on's published
meta.
