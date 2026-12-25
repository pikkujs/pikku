# Agents and addons

Read `pikku-agent` or `pikku-addon` first. Both let code reach further than it looks.

- Can an anonymous caller run the agent and spend model money? Can a caller choose the model or its parameters?
- Which tools can the agent call, and with whose authority? Can a prompt make it act for another user?
- Does an agent tool that writes need an approval?
- Which addon functions does `wireAddon` expose, and is each one meant to be public?
- Do addon routes or streams apply the app's auth, or their own?

## Addon boundaries and discovery

- Compare the requested package with the entire diff. For an addon-only move, flag copied servers, frontends, email packages, starter files and unrelated dependency changes. Identify which host owns each excluded concern.
- Check the declaration, folder and suffix together. Under `src/`, look for `functions/*.function.ts`, `systems/*.system.ts`, `agents/*.agent.ts`, `permissions/*.permission.ts` and `wirings/*.workflow.ts`. Check transport bindings such as `wirings/*.http.ts` and `wirings/*.queue.ts` too. Open each file. A renamed catch-all module still mixes responsibilities.
- Trace Pikku discovery from source through generated metadata into a consuming project. Flag hand-maintained registries or bootstrap imports that duplicate discovery. Preserve intentional world composition and documented public exports. Check package subpaths and resolved identities after a move. Distinguish checks using linked dependencies from ones using the committed pins.
- For Pikku-managed tables, follow `db/tables.ts` through database export to the schema the tests apply. Flag a second schema in a shipped SQL file or fixture. Compare constraints, indexes, owner isolation, cascades and migrations. Exclude numbered migrations stamped by `pikku db generate` in the dialect directory. Check handwritten SQL separately, even in the same folder.
