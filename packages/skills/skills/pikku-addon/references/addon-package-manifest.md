# Addon Package Manifest Reference

## Contents

- Package Structure
- pikku.config.json
- package.json (key fields)
- tsconfig.json (key fields)

`npx pikku new addon` scaffolds these files. You rarely hand-edit them — consult this when wiring exports or config by hand.

## Package Structure

```text
my-addon/
├── package.json               # imports -> dist, exports -> dist
├── pikku.config.json          # addon: true + metadata
├── tsconfig.json              # #pikku path mapping (source side)
├── src/
│   ├── services.ts            # createSingletonServices (required)
│   └── functions/
│       └── *.function.ts      # Function definitions
├── types/
│   └── application-types.d.ts # SingletonServices interface
└── .pikku/addon/              # Generated (gitignored)
```

An addon's generated tree roots one level down, at `.pikku/addon/`, so its own
leaves are reached as `#pikku/addon/<leaf>` while an application's are
`#pikku/<leaf>`. `paths` are global to a tsx process rather than scoped to the
package that declared them, and the extra segment is what stops a linked addon's
`#pikku/function` from matching the _host application's_ flat leaf.

## pikku.config.json

```json
{
  "tsconfig": "./tsconfig.json",
  "addon": {
    "displayName": "My Addon",
    "description": "What this addon does",
    "categories": ["General"]
  }
}
```

Generated files go to `./.pikku`; the `addon` block (or `"addon": true`) is what
appends the `addon` segment. An addon declares no `backends`.

**`"extension"` says where the addon has to run.** `"embedded"`: inside an app,
sharing its database. `"sealed"`: on its own, never inside an app. Left out,
whoever installs it decides, which suits a connection: functions, secrets,
variables, contracts, triggers and webhooks that pass calls to an outside
service. An addon that ships tables, agents, workflows, harnesses or Studio
screens fails codegen with PKU923 until it says. Say `"embedded"` too when its
functions only make sense inside the app, which the build cannot tell.

**Hosts can run an addon sealed, without trusting it.** For every addon that is
not embedded, `pikku all` writes `sealed/program.js`, all of its code in one
file, and `sealed/manifest.json`, what it does and which servers it needs. A
host runs it without a network and without the key. Add `"sealed"` to `files` in
package.json. If it cannot run sealed, `pikku-addon-sealed.gen.json` says why,
and the build goes on, unless it said `"sealed"`.

- Its servers come from variables whose default is an address and from a
  secret's `allowedHosts`. Name others with
  `"sealed": { "addresses": ["https://api.example.com"] }`.
- The key goes in `authorization`, or in the header `keyHeader` names. A key in
  an address or a body does not work, and neither does OAuth or a second key.
- Of the app's services it gets only `content`, for files its host keeps. As in
  an app, `createSingletonServices` has to return the `content` it was given, or
  the functions do not have it. A library with parts made for one kind of
  computer does not work.
- Its functions can call `rpc.agent.run`. The host picks the model and pays, so
  every agent names a `defineModel` export, never `provider/model`. No tools,
  other agents, workflows, memory or middleware, and no `rpc.agent.stream`. It
  throws when the host has no AI or a limit is reached: catch that if the addon
  is still useful without.
- Webhooks are left out. Mark a function that only reads `readonly: true`, or
  whoever installs it sees it as one that changes things. A connector generated
  from an OpenAPI spec has that on every `GET`.
- An addon that says `"sealed"` opens only .json files and `./sealed/` in the
  `exports` of package.json, so that no app can import its code.

## package.json (key fields)

```json
{
  "name": "@my-org/addon-todos",
  "imports": {
    "#pikku/*.js": "./dist/.pikku/*.js",
    "#pikku/*": ["./dist/.pikku/*/index.js", "./dist/.pikku/*"]
  },
  "exports": {
    ".": { "types": "./dist/src/index.d.ts", "import": "./dist/src/index.js" },
    "./.pikku/*": "./dist/.pikku/addon/*",
    "./.pikku/pikku-metadata.gen.json": "./dist/.pikku/addon/pikku-metadata.gen.json",
    "./.pikku/rpc/pikku-rpc-wirings-map.internal.gen.js": {
      "types": "./dist/.pikku/addon/rpc/pikku-rpc-wirings-map.internal.gen.d.ts"
    },
    "./.pikku/db/pikku-db-meta.gen.json": "./dist/.pikku/addon/db/pikku-db-meta.gen.json"
  },
  "files": ["dist"],
  "peerDependencies": {
    "@pikku/core": "*",
    "zod": "^4"
  },
  "scripts": {
    "prebuild": "pikku all",
    "pikku": "pikku all",
    "build": "tsc && pikku dist"
  }
}
```

**`pikku.uses` names the addons this addon calls**, as
`{ "<alias>": "<package>@<range>" }`. The addon calls `<alias>:<fn>`, typed from
that package's SDK, and the app wiring it maps each alias with `wireAddon`
`uses` (see "Calling another addon" in the skill). The older list form,
`["kysely"]`, names keys the app must map, with no SDK or version check.

**`imports` names `dist`, never the source tree.** `files: ["dist"]` is the whole
published package, and `pikku dist` copies `.pikku` and `types` into it — so a
`#pikku/*` target under `./.pikku/` resolves for the author and for nobody else.
It is a silent break: the addon compiles, packs, installs and then throws
`Cannot find module '.../.pikku/addon/function/index.ts'` on first import in the
consuming app, out of a file the consumer never wrote. The addon's own `tsc`
does not read `imports` at all — tsconfig `paths` covers it, which is why the
two maps point at different trees.

`pikku all` does read `imports`, though: it loads each file that declares a zod
schema to convert it to JSON Schema, and at runtime `#pikku` resolves through
`imports`, into a `dist` the first build has not written yet. So a schema must
live in a file that never imports `#pikku` — see "Functions" in the skill.

**`exports` targets carry the `addon` segment; the subpaths do not.** A consumer
writes `@my-org/addon-todos/.pikku/rpc/...`, exactly as it would in an
application, and the leaf stays the package's own business.

## tsconfig.json (key fields)

```json
{
  "compilerOptions": {
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "rootDir": ".",
    "outDir": "./dist",
    "paths": {
      "#pikku/*.js": ["./.pikku/*.ts"],
      "#pikku/*": ["./.pikku/*/index.ts", "./.pikku/*"]
    }
  },
  "include": ["src/**/*", "types/**/*", ".pikku/**/*.ts"],
  "exclude": ["node_modules", "dist", ".pikku/**/*.d.ts"]
}
```

`paths` resolves the source tree because `dist` does not exist yet on the build
that creates it. Both patterns are needed: the `.js` one reaches a generated
file (`#pikku/addon/variables/pikku-variables.gen.js`), the bare one reaches a
leaf's barrel (`#pikku/addon/function`). Keep the `.js` pattern first: both keys
share the `#pikku/` prefix, and TypeScript takes the first match of the longest
prefix rather than the most specific pattern. Node sorts by specificity and does
not care about the order.
