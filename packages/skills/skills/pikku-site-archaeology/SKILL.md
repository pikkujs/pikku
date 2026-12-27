---
name: pikku-site-archaeology
description: >-
  Study an existing website before rebuilding it: crawl every page and write down the screens, what every form and button does and what it stores, prices, currency, languages and outside services, as plain notes in knowledge/site/ for a person to review. Use before planning a clone, rebuild or conversion of a live site. Page layout and look is pikku-site-clone.
installGroups: [core]
---

# Site archaeology

Before a site is rebuilt, someone has to know what it does. Your job is to find out and write it down so a person can
read it and say "yes, that is the site". You build nothing: the plan is filed afterwards, from your notes, and the person reads both before anything is built.

## 1. The page list

**When `artifacts/references/<site>/reference.json` already exists, the capture was made for you before you started.**
Read it and never run the capture, `site_capture.mjs` or anything else that writes into `artifacts/references/`: those
files are checked and not yours to change. Go to the page list below and read from it; the rest of this section is for a
project with no capture.

Capture the original with this command, in the background exactly as written (the trailing `&`): run in the foreground it
outlasts the tool's timeout and is stopped. Do not write your own capture script.

```bash
mkdir -p artifacts/references/<site> && pikku ui pages capture https://the-site.example/ --out artifacts/references/<site> > artifacts/references/<site>/capture.log 2>&1 &
```

It writes the page list to `artifacts/references/<site>/pages.txt` at once (every page; a template of many alike pages,
such as hundreds of event pages, is captured through three of them and listed in `templates.json`). Within a few minutes it writes
`behaviour.json`: what every page relies on and does, read in a browser (outside hosts and what each loads, redirects,
cookies by name, fonts, media, every form with its fields and what an empty submit does, sent nowhere, each embedded
frame (a booking tool, a hosted form) with its choices, forms and hosts under `frames`, the first step of each flow a
page starts (Book, Enroll, Get Tickets, Buy, Apply, Log In, Subscribe, and any link to a hosted form: where it lands
and what it asks for, read once the step has settled) under
`actions`, menus that open,
hover, focus and scroll changes, transitions and animations, language links, script errors); `<page>.behaviour.json` has
one page's detail and accessibility tree, `interactions/` pictures before and after an opener. Wait for `behaviour.json`
and read it before you write the notes. It then captures every page (screenshots, layout, colours and fonts) and
downloads the pictures, in the background. The builders need that reference:
`pikku changes done` refuses page changes of a clone without it. That list is your to-do list. Look at **every** page on it: a page you did not look at is a page the plan will miss. If
there is no browser, fetch each page with `curl -sL` and read the text.

## 2. What to find on every page

- What the page is for, and its main sections, in plain words.
- Every **form**: its fields with their type, whether required, their options and any control beside them (a country
  code picker), its button, where an empty submit would send and what the page says about it (`validation`; one checked
  only by the server is an open question), and what the visitor sees
  after sending it (a thank-you page, an email, nothing).
- Every other thing a visitor can do: book, apply, register, log in, search, filter, pay, download (the files a page
  links to are in `behaviour.json` `downloads`).
- Prices, and the currency they are written in. The language of the page.
- How the page behaves: menus and sections that open, hover and focus states, a header that changes on scroll,
  transitions and animations, a language switch.
- Every outside service the page relies on, and what it is for: every host in `behaviour.json` `outsideHosts` and every
  link that leaves the site. Read the served HTML, not only the visible links: hosted
  forms and form backends, embeds (video, maps, calendars, social feeds), analytics and trackers, fonts and CDNs, payment,
  ticketing and booking links, newsletter and email services, the hosted CMS or page builder that serves the site, and
  sign-in.
- What the owner changes over time: events and their dates, prices and offers, testimonials, articles, sections they
  update. That is content the rebuilt site keeps in its database, not text fixed in a page.

The capture writes what each page says to `artifacts/references/<site>/content/` (`index.json` lists the pages). When
that folder is missing and no capture was made for you (see section 1), make it before you read: `node <the pikku-site-clone skill's folder>/scripts/site_capture.mjs
content artifacts/references/<site>`. It is the content the rebuilt site is seeded with: you need only enough of it to see which
blocks are lists the owner changes.

## 3. Write it down

Write plain notes in `knowledge/site/` (follow the pikku-knowledge skill for the note format) and run
`pikku knowledge validate`:

- `index.md`: one line per page: its path and what it is for.
- `forms.md`: every form: the page, the fields, what happens on sending, and what the owner would need to see afterwards.
- `things-kept.md`: what the rebuilt site must remember (enquiries, subscribers, bookings, applications, events and so
  on) and the content the owner changes over time, in plain words, each with the pages it comes from.
- `prices-and-languages.md`: the prices, the currency and the languages, page by page.
- `interactions.md`: what opens, hovers, focuses, scrolls, moves and switches language, on which pages, before and after.
- `outside-services.md`: each outside service, the pages it is on, what it does there, and a decision: replace it (with
  what, inside the app) or keep it (and why, e.g. the owner's payment account).
- `open-questions.md`: what you could not tell from the outside (logins, payments, anything behind a form).

Say which page each fact comes from. Write "not seen" for anything you could not see. Never guess a price, a currency
or a field.

## 4. Ask the person first, in one turn

Before you file, ask one short question when the capture shows either of these, both in the same message. Ask only
once `behaviour.json` is written, however long that takes: it, not your own fetches, says what there is to ask.

- **The site's own other apps**: sub-domains or sibling hosts of the same registrable domain (`behaviour.json`
  `siblings`, such as `app.<site>` or `info.<site>`). List each host with what the capture saw of it (its first page's
  title, and whether it has a sign-in, a shop or forms). Default: out of scope, kept as a link and an open question.
- **Payments the site takes**: `behaviour.json` `payments` (a payment provider's links or scripts on the site's own pages,
  such as `buy.stripe.com`, `js.stripe.com`, PayPal or a shop's checkout), or pages that sell something through the site
  builder's own checkout (Wix Bookings, Events or Pricing Plans, Squarespace Commerce, a Shopify cart), even with
  `payments` empty. Ask which payment provider they use, listing what the capture saw per provider. Default: keep the existing checkout or payment links and leave the replacement open.
  In Appi Studio, offer Stripe as two answers, so choosing it also says whose account the app starts on: "Stripe, with a
  test sandbox set up for me" (needs an Appi account; it is made when the app is first published to a test stage in the
  cloud, and they claim it later) and "Stripe, with my own account" (they add their own keys). Never ask for a key in the
  chat. A
  provider seen only inside another provider's embed (an Acuity or other booking frame loading Stripe) does not ask by itself.

End the turn with that question and do not file. File after the answer. A sibling host they plan in is captured with
`pikku ui pages capture <its url>` and planned like the main site; the others stay links with an open question. How the
plan handles the payment answer is in `references/planning-from-the-notes.md`.

## 5. Then plan from it

Do not build. When the capture was made for you, write the plan to `artifacts/plan.json` (a JSON array, the shape the
pikku-changes skill gives) and stop there: it is checked and filed for you, and you do not run `pikku changes file`.
Otherwise go back to the pikku-changes skill and file the plan from your notes, following
`references/planning-from-the-notes.md` (what a plan for a site holds: the capture and frame changes, pages, new pages, templates, the starter's defaults). Finish with
a few lines: how many pages you looked at, the forms you found, and the open questions.
