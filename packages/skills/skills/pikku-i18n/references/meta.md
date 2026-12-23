# Translating meta

Meta text — a function's `title`/`description`, a secret's `displayName`, a
scope's `description`, a workflow step's name — stays in code in the base
language (`metaLocale`, normally English). Another language is an override in
`i18n/<locale>.json` at the package root. It is not Paraglide and not
`messages/`: those are for UI copy.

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
    "billing": { "scopes": { "read": { "description": "Rechnungen lesen" } } }
  },
  "workflow": {
    "projectStart": { "node": { "Make the project": "Projekt anlegen" } }
  },
  "addon": {
    "whatsapp": {
      "function": { "sendMessage@v1": { "title": "Nachricht senden" } }
    }
  }
}
```

- The shape is kind → id → property. The id is exactly what the meta is keyed
  by: `pikku meta functions` shows function ids, a workflow step is its
  `workflow.do('<name>', …)` name. Kinds: `function`, `trigger`, `messaging`,
  `workflow` (+ `node`), `node`, `secret`, `variable`, `credential`, `keypair`,
  `scope` (+ `scopes` children), `role`, `flag`, and `addon.<namespace>` in an
  app.
- Translate only what you want; the rest shows the text from code.
- Keep every `{placeholder}` from the base text, renamed nowhere: a different
  set fails with PKU380.
- An override of something that does not exist fails with PKU379 and names the
  nearest real path — usually a typo or a function that was renamed or got a
  new `@v2`. Fix the id; do not delete the check.
- Do not create `i18n/<metaLocale>.json` (PKU382): change the code instead.
- Name files with the canonical tag (`de-AT.json`, not `de-at.json`), and never leave a value empty: both fail with PKU382. Delete the key to show the code's text.
- `pikku all` compiles to `.pikku/i18n/<locale>.json`; never edit that.
- Reading: `metaService.getFunctionsMeta({ locale: 'de' })` (and the other text
  getters). Each key falls back `de-AT` → `de` → code. A translated step name is
  on the node's `displayName`; keep matching runs by `stepName`.
- An optional `i18n/<locale>.lock.json` records which base text each
  translation was made from (`{ "function.getUser.title": { "en": "<sha256[:12]>", "by": "human" } }`);
  PKU381 warns when the code's text has changed since.
