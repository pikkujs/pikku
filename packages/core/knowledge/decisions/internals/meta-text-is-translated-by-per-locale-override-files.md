---
type: decision
title: Meta text is translated by per-locale override files, never in the meta itself
description: English stays inline and in the verbose meta; i18n/<locale>.json is a nested kind → id → property override tree that pikku all checks and compiles to <outDir>/i18n/<locale>.json, and the meta service overlays it only when a getter is given { locale }
tags: services, i18n
---

# Meta text is translated by per-locale override files, never in the meta itself

The text an author writes in code — a function's `title` and `description`, a
secret's `displayName`, a workflow step's name — is the base language of the
meta (`metaLocale`, English unless the config says otherwise). Another language
is an **override** of that text, authored per package in
`i18n/<locale>.json`, nested kind → id → property:

```json
{
  "function": { "getUser": { "title": "Benutzer abrufen" } },
  "scope": {
    "billing": { "scopes": { "read": { "description": "Rechnungen lesen" } } }
  },
  "workflow": {
    "projectStart": { "node": { "Make the project": "Projekt anlegen" } }
  },
  "addon": { "greeter": { "function": { "wave": { "title": "Winken" } } } }
}
```

The id is the key the meta is recorded under (a function id, a secret's name,
a workflow's name, a scope root and then its `scopes` children, a DSL step's
node id). The translatable properties per kind are the closed list in
`META_TRANSLATABLE_PROPERTIES` (`packages/core/src/i18n/meta-overrides.ts`, exported only as the unpinned `@pikku/core/internal/i18n`; the public surface is the optional `{ locale }` on the meta service);
model-facing text (agent instructions, MCP tool text) and identities are not in
it on purpose.

## The build rule

`pikkuMetaI18n` (`packages/cli/src/functions/wirings/i18n/`) runs in `pikku all`
after every meta file is written and checks each catalog against the meta just
generated (the verbose copy, read back through `LocalMetaService`, so it sees
exactly what a consumer sees):

| Case                                                                                                                                                                     | Result                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| an override of an entry, property or kind that does not exist, or of a property the entry has no text for                                                                | PKU379, failure, naming the nearest real path |
| a translation whose `{name}` placeholders differ from the base text                                                                                                      | PKU380, failure                               |
| a value that is not a string or object where one belongs, invalid JSON, a file not named for a locale, an `addon` branch in an add-on, a catalog for `metaLocale` itself | PKU382, failure                               |
| a translation missing                                                                                                                                                    | nothing: the base text shows                  |
| `i18n/<locale>.lock.json` records a hash of base text that has since changed                                                                                             | PKU381, warning                               |
| an add-on with `i18n/` whose package.json `files` does not list it                                                                                                       | PKU383, warning                               |

The lock is keyed by the dotted path (`function.getUser.title`) with
`{ "en": sha256[:12], "by": "human" | "machine" }`; a leaf with no lock entry is
never stale. The dotted path is only a diagnostic and lock key — lookups always
walk the JSON tree, so ids containing dots, colons or spaces need no escaping.

Only the per-unit child pass (`--backend` together with
`PIKKU_DEPLOY_CODEGEN=1`, the same test `services.ts` uses) sees a filtered
slice of the meta, so only it drops overrides of entries outside its slice
instead of failing: the parent shared pass already checked the whole catalog.
`pikku all --backend X` and `pikku dev --backend X` without the flag check like
any other run. A catalog file must be named with the canonical locale tag
(`de-AT.json`, not `de-at.json`), so a case-sensitive and a case-insensitive
disk find the same file; the meta service canonicalises a requested locale the
same way and treats anything that is not a plain `language[-subtag]` tag as no
locale (English), without touching the file system. Its override caches are
bounded (LRU). An empty translation is refused (PKU382), and a graph workflow
node with no `stepName` is addressed by its node id.

## What the meta service does

Every getter that returns translatable text takes an optional
`{ locale }` (`getFunctionsMeta`, `getTriggerMeta`, `getMessagingMeta`,
`getWorkflowMeta`, `getSecretsMeta`, `getVariablesMeta`, `getCredentialsMeta`,
`getScopesMeta`, `getSystemRolesMeta`, `getFeatureFlagsMeta`). Without a locale
the getter runs exactly the code it ran before, so OpenAPI, MCP, agents and the
console read the same objects, byte for byte. An implementation of
`MetaService` written before the parameter existed still satisfies the
interface, and `getMetaOverrides` is optional for the same reason.

With a locale, the service reads `i18n/<locale>.json` for each step of the
fallback chain (`de-AT` → `de`) through `readFile`, and, for each installed
add-on in `addon/pikku-addons-meta.gen.json`, the add-on's compiled file through
`readPackageFile`. Precedence per property is: the app's override (`de-AT`,
then `de`), then the add-on's own translation (`de-AT`, then `de`), then the
base text. A missing or unparseable file is the base text, never an error, so
an old build or an old add-on reads as English. Results are cached per kind and
locale; `clearCache()` clears them with everything else.

A translated workflow step is written to the node's `displayName` (and the
matching `plannedSteps` entry's), never to `stepName`: the step name is the
step's identity in the engine and in run history, so a consumer shows
`displayName ?? stepName` and still matches stored runs by `stepName`.

## Decisions settled while building it

**Which add-on meta location is canonical.** The package's `./.pikku/*` export,
which resolves to `dist/.pikku/addon/*` in a built or published add-on — the
same files the inspector's `addon_load` and `addonRequirements` read.
`LocalMetaService.readPackageFile` reads the literal `<pkg>/.pikku/` directory,
which only exists in a workspace add-on's source tree (where the generated tree
is one level down, `.pikku/addon/`). So the add-on's override file is read from
`../dist/.pikku/addon/i18n/<locale>.json` first and `addon/i18n/<locale>.json`
second, both relative to `readPackageFile`'s root; `readPackageFile` itself is
unchanged. The CLI resolves an add-on's English through the export
(`require.resolve('<pkg>/.pikku/function/pikku-functions-meta.gen.json')`). The
add-on writes its compiled overrides under its out dir, so `pikku dist` ships
them in `dist/.pikku/addon/i18n/` with no extra step.

**Where an entry's add-on origin is recorded.** No new field. An add-on's
translations reach the app's own meta three ways, all from what the meta
already holds: an entry keyed `<namespace>:<id>` takes `addon[namespace]`'s
text for `<id>`; a secret, variable or credential an add-on merged into the app
(the inspector keeps the add-on's record key when it merges, even when
`wireAddon` renames the id) takes it by key, but only when the entry's
`sourceFile` lies inside that add-on's package root, so an app secret that
shadows an add-on's key keeps the app's text and two add-ons declaring the same
key each translate only the entry they declared; a scope tree takes it from the
add-on its existing `origin.package` names.

**Override file granularity.** One file per package and locale,
`<outDir>/i18n/<locale>.json`, holding every kind in the authored nested shape.
The getters are per kind, but a viewer switching language reads several kinds
at once, and one small immutable file per locale is one read (one GET on remote
storage) instead of a dozen; the file is a few kilobytes per add-on.

## What this rules out

- **Derived dotted keys** (`function.getUser@v1.title`) as the lookup key: ids
  contain dots and colons, so the string form needs escaping and invites
  collisions. The nesting makes every id a plain JSON key.
- **A translation field inside the verbose meta** (`i18n: { de: … }`): every
  caller that wants English would parse every language, and every reader of
  the verbose JSON would see a new field.
- **Paraglide for meta**: its compiled module ids are lossy and unchecked for
  duplicates, and meta needs no per-message tree-shaking. Paraglide stays the
  mechanism for UI copy.
- **Baking a workspace language into the meta at build time**: one viewer in
  German and another in English must read the same build.
