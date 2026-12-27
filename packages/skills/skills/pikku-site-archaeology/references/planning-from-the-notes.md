# Planning from the notes (a clone or a conversion)

A brief that names a site is planned from what the site holds, not from its address. The notes in `knowledge/site/` come first (`index.md` first, then the rest). Then file the plan from them, with the general
rules of the `pikku-changes` skill, and these on top:

- The data change stores what `things-kept.md` and `forms.md` say, in the currency and languages `prices-and-languages.md` says,
  and the plan covers every form and page you found. The content the owner changes over time (events, prices and offers,
  testimonials, articles, sections they update) is records in tables the data change creates (its body names them), read
  by the pages; never a catalogue written into code. Wording that does not change (menu labels, buttons, footer) stays in
  the i18n messages.
- **Each fact lives in one place.** What a page draws as a list (events with their dates and prices, testimonials,
  articles) is records. Running prose is one text record per page section, edited as text, with its links inside it.
  Never plan the same date, price, name or link both as a record and inside prose, and never code that swaps record
  values into captured text. You decide which repeated blocks are such lists, from `content/index.json` and a few of the
  `content/pages/<id>.json` files; name them, with the pages they come from, in the data change. Where one page holds
  listings of different kinds side by side (the same event at two venues, a festival beside regular dates), say in the
  change whether they are separate records and which field tells them apart, so the seed never merges them.
- **Content is seeded from the capture, never typed and never seeded for development only.** The capture writes
  `artifacts/references/<site>/seed/` (`site_page.json`, `site_block.json`, `pictures/`; the columns are in the
  pikku-site-clone skill), and `pikku db seed --from artifacts/references/<site>/seed --tables site_page,site_block` loads it (a record whose `slug`
  exists is skipped, never updated, so a rerun changes nothing and never overwrites an edit). No script, no app code
  and no config names it. No change writes page text into
  `db/<engine>-dev-seed.sql`, messages or components (`pikku changes done` refuses it), and no change's job is to publish
  or sync content.
- **The data of a clone is more than one change.** Two, side by side, neither depending on the other:
  1. **The site's content**: the `sitePage` and `siteBlock` tables, their owner collections and the `mock: true`
     signature of the function that gives a page its content (`getPublicSitePage`). "Done when"
     `pikku db seed --from artifacts/references/<site>/seed --tables site_page,site_block` fills an empty database with
     every page of `content/index.json`, and running it again changes nothing.
  2. **What visitors send**: one table per form, its read-only owner collections (separate scopes for sensitive
     answers) and the `mock: true` signature of each `submit...` function.

  **A function's signature is declared in the same change as the table it writes**, with the form's fields written once
  (the table's columns are the fields; the signature takes them). The content change declares only `getPublicSitePage`:
  it never lists a form's fields, and the forms change never refers to another change's signatures.

  The real body of each public function, and each form with what it saves, is a later change of its own. Keep every
  change small enough to review at once: one that lists tables, a seed and several functions is several changes.

- **A table of the site's own content the capture gives no seed for is not planned.** The capture fills `site_page` and
  `site_block` and nothing else, and no change types content in. Events with their dates, coaching rates, testimonials,
  placement records and other repeated facts of the site's content stay `site_block` rows (list or Markdown blocks) until a
  seed exists for them; name them in an "Open question: ..." in the content change, never as tables of their own.
  This rule is about content the original site shows. It does not cover what the rebuilt site collects or owns:
  **a table for what visitors send (each form's answers) is planned**, with its owner-only collections and scopes,
  and so are the owner and sign-in data. Those tables start empty by design, and visitor answers are never stored as files
  or in storage buckets in their place: the owner has to list, sort and open them, and the scopes need a collection.
- **A clone is a few templates, not one change per page.** The pages of `pages.txt` are `site_page` records; a `page`'s
  words and pictures are `site_block` records and a `document`'s text is its `markdown`, so one route renders any of them
  (for example `/$slug`: the page, its blocks in `position` order, one component per block type, or the Markdown of a
  document, generated statically at build time). Plan one `frontend` change for that route. Its `"pages"` are the few
  captured routes that differ most in layout (a plain text page, one with pictures, a document), and its body says the
  compare is run on every other page of `pages.txt` and every mismatch is fixed in the template, not in a page of its
  own. `pikku changes done` compares only the pages a change lists, so this is the builder's own check of the rest. A page
  gets a change of its own only when its layout is one no block renderer can draw from the records (the home page, an
  event page with its sections, a form page), and then it is a layout that every page of that kind shares, named by its
  pattern and count. A plan with one change per group of pages ("Rebuild About and Reviews", "Rebuild the Workshop
  events") has missed this: the pages are a handful of templates beside the data, frame, function and form changes.
- **Every change that renders pages says where its words come from**: its body names the function from the data change that gives
  its pages their content, such as "Content: from getPublicSitePage; type no page text into code or messages". The
  builder of that change reads only its body. Every change that lists `"pages"`, the frame change too,
  depends on the data change and on the change that gives that function its real body: the compare runs a server where a
  `mock: true` function answers an error, so such a page cannot even be photographed.
- An owner area in the same app: a `frontend` change with `"newPages": ["/admin", ...]` where the signed-in owner lists,
  adds, edits and removes those records and reads what the forms sent. It depends on the data change. Never a separate app.
  Those records, and what the forms sent, use the collection backend, within the limits in `pikku-changes`: the data change
  declares them in `db/collections.ts`, and the `/admin` pages are built to call the generated functions. The functions the
  public forms submit to are hand-written.
- Before a change plans a backend of its own for a feature (a blog or news posts, a newsletter list, appointment
  booking, a shop), look for an addon that already does it: run `pikku addons search <one word> --json` once per such
  feature the capture shows (`blog`, `newsletter`, `booking`; `--json` shows each match's whole description). Pages,
  editable content, contact and application forms and spam protection need no search. The search matches single words best: on no match, try one other word. Use an addon only when its
  description covers what the capture shows: the data change names its package and wires it, once, instead of planning
  those tables and functions: no signature, mock or hand-written stand-in for what it covers. The change cites the
  capture evidence and says what the addon leaves to the app. Decide from that description alone: never plan an addon
  with a fallback of your own ("if it supports ..., else ..."). The pages, `/admin` too, are built to call the
  functions it ships, the owner's side (writing, moderating) too, whose names the builder reads once it is wired; a
  Studio screen it ships is not part of the app, and no owner task is left to it.
  What the addon's flow needs from the app is planned too (a double opt-in needs its confirmation email and the confirm
  and unsubscribe pages). A match never adds a feature the original lacks, and never takes over a booking, sign-up or checkout the plan keeps. With no such addon, plan it as
  above, without mentioning the search. Payments follow the payment rule below.
- The rebuilt site does what the original does, no more. A route, form, table or email comes from the capture: an original
  page, form or redirect, an email the original visibly sends or promises, the owner area, or the data of a service being
  replaced. Anything seen only in policy or legal text, or implied by a service's name (a newsletter the privacy policy
  mentions, an email a booking tool may send), is an "Open question: ..." in the nearest change, never a change, route,
  table or email of its own.
- A site builder's or CMS's untouched sample content (WordPress's "Hello world!" post, its comment and author pages, a
  theme's demo page, placeholder text) is not a feature: no table, form, addon, page or change for it. Name its paths in
  one "Open question: ..." in the data change (keep or drop).
- Every change body ends with `Evidence:` and one line per feature it plans (a route, form field, table, outside-service
  decision, interaction): `- <feature>: <source>`, where the source is `page:<id>` (a captured page), `behaviour:<key>`
  (a key of `behaviour.json`, such as `forms[0].fields`, `outsideHosts.<host>`, `interactions`, `redirects`),
  `note:<file in knowledge/site/>` or a captured URL. A route, form field, table, outside-service decision or interaction
  needs a primary source where the capture has one: `page:`, `behaviour:` or a captured URL. A `note:` may be added as
  context, never alone. A form or flow inside an embedded service (a booking tool, a hosted form) is evidenced by
  `behaviour:frames` (its choices, forms, fields and hosts), and the first step of a flow behind a link or button (a hosted
  form, a checkout, a sign-in) by `behaviour:actions`; a page fetched with curl is not evidence. A member or sign-in area is
  an original feature only where `actions` shows its step; later steps the capture did not reach are open questions. A feature with no
  source is not planned: it is an "Open question: ..." in the nearest change.
- Every service in `outside-services.md` and every host in `behaviour.json` `outsideHosts` is named by a change: one that
  replaces it (a hosted form becomes the app's own form and table, a tracker or error reporter is removed, fonts and pictures
  are served by the app, the page builder's hosting is the rebuilt app), or one that keeps it, in the body of the change that
  links to it: "Decision: keep <service>: <why>". Before filing, check each one against the plan's bodies.
- A form hosted elsewhere that collects the owner's own answers (Google Forms, Typeform, Jotform, a form backend, a page
  builder's form), linked or embedded, is part of the site: it becomes the app's own form, table and owner list, with
  every field `behaviour.json` shows. Sensitive answers (health, safeguarding) are no reason to keep it hosted: rebuild
  it, with an "Open question: ..." for who reads them and how long they are kept. What the person answered about other
  sites or about payments does not cover it. It stays a link only when it is plainly someone else's form, or when the
  capture did not reach its fields (an "Open question: ...").
- A document or spreadsheet the site only links to (Google Sheets or Docs, a shared drive file) stays a link ("Decision:
  keep ..."), with an "Open question: ..." about bringing it in: the capture does not hold its contents, so no table,
  page or import comes from them.
- A password-protected page whose content the capture could not see is no change of its own and gets no stand-in: it is
  an "Open question: ..." in the data change (what is behind it and how it moves, since the old site goes away).
- The site's own sub-domains and sibling apps are planned only as the person answered when asked (the site study's step 4):
  one left out is a link and an "Open question: ..." in the change that links to it.
- A checkout, booking or payment the original runs on a hosted service (a shop's cart and checkout, a booking tool, a
  subscription) stays in place, linked from the rebuilt pages, until the person confirms what replaces it (the payment
  processor, its account and its rules): the plan says so as "Decision: keep <service> until ..." and an "Open question: ..."
  for the replacement. No change removes a working purchase path before that.
- Payments follow the person's answer to the payment question of the site study (step 4), and the existing checkout or
  payment link stays in place until they confirm its replacement:
  - **Stripe**: a change that wires `@pikku/addon-commerce-stripe` (catalogue, cart, hosted Stripe Checkout, orders,
    fulfilment, refunds and its webhook, for one-off purchases only) instead of the plan's own cart, order and checkout
    tables, citing the capture's Stripe evidence (`behaviour:payments`). The addon ships its tables as SQL per dialect,
    which the published Pikku CLI reads and the next CLI release refuses: the change says it needs a release of the addon
    that declares its tables in `db/tables.ts` before the project moves to that CLI. The change also says whose Stripe
    account it starts on:
    - **A test sandbox set up for them**: "Decision: start on a Stripe test sandbox". The change leaves
      `STRIPE_SECRET_KEY` declared and unset: the cloud makes the sandbox, and fills the key, when the app is first
      published to a stage that is not production. It takes no real payments, and there is none on their own computer.
      The sandbox does not fill `STRIPE_WEBHOOK_SECRET`: until that is set, an order's payment is only updated when the
      buyer comes back from Stripe, and the change says so. Production needs their own live keys: an "Open question: ...".
    - **Their own account**: "Decision: use the owner's Stripe account". They add `STRIPE_SECRET_KEY` as a secret of the
      app; the plan and the code never hold it.
    - **Stripe, without saying which**: "Open question: ..." for the account. The change is built the same way.
  - **Another provider**: a change that uses an addon for it: an existing one first (`pikku addons search <provider>`), else
    one generated from the provider's OpenAPI document (`pikku addons search <provider> --openapi`, then
    `pikku addons add <name|url|path>`); a provider with no published OpenAPI document is an "Open question: ...".
  - **No answer, or they do not know**: keep the existing checkout or payment links, with an "Open question: ..." for the
    replacement.
  - Recurring payments (subscriptions, plans, memberships) are an "Open question: ..." naming better-auth's Stripe
    plugin, never the commerce addon.
- Moving the domain (DNS, registrar, mail records, the old host's shutdown) is the owner's operation, not app code: it is an
  "Open question: ..." in the data change, never a change of its own.
- A clone needs its look first. The capture is already in `artifacts/references/<site>/` (with `behaviour.json`): file no
  capture or "complete the reference" change. A step or page the capture could not reach is an "Open question: ..." in the
  change that needs it. Then a frame change
  (`frontend`: header, footer, theme). Every page change depends on the frame change, so no page is built before the frame exists.
- The frame change carries the shared behaviour of `interactions.md` (the menu that opens, the header on scroll, hover and
  focus states, transitions, the language switch), and a page change the behaviour of its own pages. A change that builds a
  form lists every field with its type, whether required, its options and any control beside it, and the validation and
  receipt the original shows.
- Every `frontend` change lists the pages it builds in `"pages"`, as route paths: `"pages": ["/", "/about"]`. At most 5 pages per
  change, and each page in one change only: the one that finishes it. `pikku changes done` compares exactly those pages with the original and refuses until each one matches.
- Pages that share a template are one change, not one change each: every product page of a shop, every collection, every article,
  every event. Write one change for the template, list a few of its routes as `"pages"` to check it on, and name every
  route that follows it in the body (language versions too): each page of `pages.txt` is named by its path in some change.
  A template the capture sampled (`templates.json`: its pattern, how many pages and the few captured) is named by its
  pattern and count, such as `/event-info/*` (548 pages), with its captured routes; its pages are records, not routes
  written one by one. The catalogue (the products, the articles) belongs in the data change as records, not in pages;
  the capture holds only the sampled pages' content, so an "Open question: ..." there says where the rest comes from. A plan of
  dozens of changes with one page each is a plan nobody can build or review.
- A page the original does not have (an owner screen, a sign-in, an admin list, a page that is new in the rebuilt site) cannot be
  compared: list it in `"newPages"`, not in `"pages"`, e.g. `"newPages": ["/app/calendar"]`. A change with only new pages is not
  held to a compare.
- The starter's `/` redirects to the owner login, and its sign-in and shell carry the starter's own wording ("Cloud Starter").
  The frame change makes `/` serve the site's main page and replaces every starter string in `apps/app/messages` with the site's
  own, so a visitor never lands on a login screen and the owner area says whose it is.
