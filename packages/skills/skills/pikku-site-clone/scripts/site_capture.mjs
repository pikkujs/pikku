#!/usr/bin/env node
// site_capture.mjs: capture and compare the reference of a website you are cloning, from the RENDERED page.
//   node site_capture.mjs pages <root-url>                          page list: sitemap(s), else internal links
//   node site_capture.mjs capture <out-dir> [--viewports 1440,390,1920] [--tiles] [--jobs 4] <url|@file-with-urls> ...
//   node site_capture.mjs pictures <out-dir>                        download the pictures the capture listed (capture does it too)
//   node site_capture.mjs shot <out-dir> <url> [--width 1440]       one page, one width: screenshot + tiles, quick (use after each change)
//   node site_capture.mjs compare <reference-dir> <clone-dir> [--page id] [--width 1440]
//                                                                   section-by-section differences (columns, pictures, height) and a match score
//   node site_capture.mjs check <base-url> <reference-dir> [--page id | --all]
//       no flag: every page answers 200, has its content in the server-rendered HTML, its links resolve (no browser, quick)
//       --page id: also open that page in the browser at 390/1440/1920 and report horizontal overflow, broken pictures, script errors
//       --all: the same for every page, 4 at a time (slow: run it in the background, output to a file); prints only problems
//   capture writes per page and width: <id>-<width>.jpg (screenshot), .layout.json (sections), .style.json (computed style of the
//   page background, header, h1/h2/h3, first paragraph, primary button, text column: pikku ui pages compare diffs it against yours)
//   capture first writes per page <id>.behaviour.json (at 1440: hosts, redirects, headers, console, cookies by name, storage keys,
//   fonts, media, accessibility tree, forms and an empty submit held back, hover/focus/open/scroll before and after, transitions;
//   opener pictures in interactions/) and behaviour.json, the site's summary with robots.txt and its outside hosts.
//   <id>.json lists the page's pictures ({ src, file }); capture downloads them into <out-dir>/pictures/ and sets `file`
//   (relative to <out-dir>); pictures/index.json maps each original address to its file and pages. capture.json lists the run.
// `pikku ui pages capture <url> --out artifacts/references/<site>` runs the same capture (page list included) from the CLI.
// <out-dir>/<reference-dir> is the project's reference artifact: artifacts/references/<site> (site = the original's host name).
// To compare your pages with it use `pikku ui pages compare --reference artifacts/references/<site> --baseUrl <url>`.
// Needs a Chromium and playwright-core: PIKKU_CHROMIUM (or PLAYWRIGHT_CHROMIUM_PATH) = path of the chrome binary, PLAYWRIGHT_CORE = path of the playwright-core
// module (default: `playwright-core` resolved from the current directory). Browser profile, tmp and downloads stay under <out-dir>/.browser while it runs, and are removed after.
// Tiles and pixel scores use ImageMagick (`convert`, `compare`) when it is installed.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
  rmSync,
  statSync,
  linkSync,
  copyFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'

const sh = (cmd, args) => {
  try {
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (e) {
    return String(e.stderr || '') + String(e.stdout || '')
  }
}
const idOf = (url) => {
  const p = new URL(url).pathname.replace(/^\/+|\/+$/g, '')
  return p ? p.replace(/\//g, '__') : 'index'
}
const UA =
  'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

// ---------------------------------------------------------------- pages
const BUSY = new Set([429, 503])
/** The pages the last `pages()` call found in the site's sitemap(s), for `capture` to write as sitemap.txt. */
let sitemapListed = []
/** The site's page list: sitemap(s), then same-site links, on the host the address lands on (a bare domain that moves to www). */
export async function pages(root) {
  sitemapListed = []
  let landed = root
  try {
    landed =
      (
        await fetch(root, {
          headers: { 'user-agent': UA },
          signal: AbortSignal.timeout(20000),
        })
      ).url || root
  } catch {}
  const base = new URL(landed).origin
  const seen = new Set(),
    out = [],
    inSitemap = new Set()
  // a shop's cart and checkout links start an order when opened: never a page to capture (CHANGES_STATE)
  // a CMS's own machinery (its API, feeds, uploads and admin) and files of any kind are not pages
  const MACHINERY =
    /^\/(wp-json|wp-admin|wp-content|wp-includes|xmlrpc\.php|feed|comments\/feed|cdn-cgi)(\/|$)|\/feed\/?$/i
  const FILE =
    /\.(jpe?g|png|gif|webp|avif|svg|ico|pdf|css|js|mjs|map|xml|json|txt|webmanifest|woff2?|ttf|otf|eot|mp3|m4a|wav|ogg|mp4|webm|mov|zip|docx?|xlsx?|pptx?|csv|ics|epub)$/i
  const add = (u) => {
    try {
      const x = new URL(u, base)
      x.hash = ''
      x.search = ''
      if (
        x.origin === base &&
        !CHANGES_STATE.test(x.pathname) &&
        !MACHINERY.test(x.pathname) &&
        !FILE.test(x.pathname)
      ) {
        const k = x.origin + (x.pathname.replace(/\/+$/, '') || '/')
        if (!seen.has(k)) {
          seen.add(k)
          out.push(k)
        }
        return k
      }
    } catch {}
  }
  // a site that says "too many requests" has not said there is no page: wait as it asks and ask again
  const ask = async (u) => {
    for (let n = 0; ; n++) {
      const r = await fetch(u, {
        headers: { 'user-agent': UA },
        signal: AbortSignal.timeout(20000),
      })
      if (!BUSY.has(r.status) || n === 3) return r
      const after = Number(r.headers.get('retry-after') ?? NaN)
      await new Promise((ok) =>
        setTimeout(
          ok,
          1000 * Math.min(Number.isFinite(after) ? after : 2 ** (n + 1), 20)
        )
      )
    }
  }
  const get = async (u) => {
    try {
      return await (await ask(u)).text()
    } catch {
      return ''
    }
  }
  const maps = [`${base}/sitemap.xml`]
  const robots = await get(`${base}/robots.txt`)
  for (const m of robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)) maps.push(m[1])
  const done = new Set()
  while (maps.length) {
    const m = maps.shift()
    if (done.has(m)) continue
    done.add(m)
    const x = await get(m)
    // a sitemap index may name its parts with a query (a shop's `sitemap_products_1.xml?from=1&amp;to=9`)
    for (const l of x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
      const loc = l[1].replace(/&amp;/g, '&')
      if (/\.xml(\?|$)/i.test(loc)) maps.push(loc)
      else {
        const listed = add(loc)
        if (listed) inSitemap.add(listed)
      }
    }
  }
  sitemapListed = [...inSitemap]
  // the sitemap is the list; internal links catch what it misses. Only what answers with HTML is a page: a feed, an API
  // answer, a redirect off the site or a download linked from a page is not captured as one.
  // Eight at a time: the page list is what the capture writes first, and a site of a hundred links is read in seconds.
  const listed = new Set(out)
  add(landed)
  const queue = [...new Set([base + '/', ...out])],
    notPages = new Set()
  let next = 0
  const found = (href) => {
    const before = out.length
    add(href)
    if (out.length > before) queue.push(out[out.length - 1])
  }
  // a link to another host of the site (get.<site>, the bare domain) that only moves to a page here names that page,
  // which no sitemap or same-site link may list. One hop is asked for and not followed, never for a link with a query.
  const domain = (h) =>
    h
      .split('.')
      .slice(/\.(co|com|org|net|ac|gov)\.[a-z]{2}$/.test(h) ? -3 : -2)
      .join('.')
  const asked = new Set()
  const alias = async (href) => {
    let u
    try {
      u = new URL(href)
    } catch {
      return
    }
    u.hash = ''
    if (
      !/^https?:$/.test(u.protocol) ||
      u.search ||
      u.host === new URL(base).host ||
      domain(u.hostname) !== domain(new URL(base).hostname)
    )
      return
    if (changesState(u.href) || asked.has(u.href) || asked.size >= 40) return
    asked.add(u.href)
    try {
      const r = await fetch(u.href, {
        redirect: 'manual',
        headers: { 'user-agent': UA },
        signal: AbortSignal.timeout(10000),
      })
      const to = r.headers.get('location')
      if (r.status >= 300 && r.status < 400 && to) found(new URL(to, u).href)
    } catch {}
  }
  const visit = async (u) => {
    let html = ''
    try {
      const r = await ask(u)
      // still busy: a page the sitemap lists stays listed
      if (BUSY.has(r.status) && listed.has(u)) return
      if (
        !r.ok ||
        !/text\/html/i.test(r.headers.get('content-type') || '') ||
        new URL(r.url).origin !== base
      ) {
        notPages.add(u)
        return
      }
      html = await r.text()
    } catch {
      notPages.add(u)
      return
    }
    // an address a script puts together (`href="'+item.url+'"`) is not a link
    for (const h of html
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .matchAll(/href="([^"#]+)/g)) {
      const href = h[1].replace(/&amp;/g, '&')
      found(href)
      if (/^https?:\/\//i.test(href)) await alias(href)
    }
  }
  const worker = async () => {
    while (next < queue.length && next < 200) await visit(queue[next++])
  }
  // a worker that finds the queue empty ends; new links found later are picked up by the ones still running, so run rounds until none is left
  while (next < queue.length && next < 200)
    await Promise.all(Array.from({ length: 8 }, worker))
  return out.filter((u) => !notPages.has(u))
}

/** First path segments that hold distinct pages, not one template: a language version, a CMS's own pages. */
const NOT_A_TEMPLATE = /^([a-z]{2}(-[a-z]{2})?|pages?|p|info|legal|policies)$/i

/**
 * Pages that share a template (every event, post, product or profile under one first path segment) are many and alike:
 * when a group has `min` or more pages, the capture takes `per` of it and lists the group as a template,
 * `{ pattern, count, sampled }`, so a site of hundreds of event pages is captured in minutes and its plan still sees
 * every page. Smaller groups, language versions and a CMS's own pages are all kept.
 */
export function sampleTemplates(urls, per = 3, min = 20) {
  const groups = new Map()
  for (const u of urls) {
    const parts = new URL(u).pathname.split('/').filter(Boolean)
    const key =
      parts.length >= 2 && !NOT_A_TEMPLATE.test(parts[0])
        ? `/${parts[0]}/*`
        : null
    if (key) groups.set(key, [...(groups.get(key) || []), u])
  }
  const templates = [...groups]
    .filter(([, members]) => members.length >= Math.max(min, per + 1))
    .map(([pattern, members]) => ({
      pattern,
      count: members.length,
      sampled: members.slice(0, per),
    }))
  const skipped = new Set(
    templates.flatMap((t) => groups.get(t.pattern).slice(per))
  )
  return { capture: urls.filter((u) => !skipped.has(u)), templates }
}

// ---------------------------------------------------------------- in-page extraction (runs in the browser)
export function extractInPage() {
  const W = document.documentElement.scrollWidth,
    H = Math.max(
      document.documentElement.scrollHeight,
      document.body.scrollHeight
    )
  const vis = (el) => {
    const cs = getComputedStyle(el)
    if (
      cs.display === 'none' ||
      cs.visibility === 'hidden' ||
      parseFloat(cs.opacity) === 0
    )
      return false
    const r = el.getBoundingClientRect()
    return r.width > 4 && r.height > 4
  }
  const box = (r) => ({
    x: (r.left + scrollX) / W,
    y: (r.top + scrollY) / H,
    w: r.width / W,
    h: r.height / H,
  })
  const images = [],
    texts = []
  for (const el of document.querySelectorAll('*')) {
    if (!vis(el)) continue
    const r = el.getBoundingClientRect()
    if (
      el.tagName === 'IMG' ||
      el.tagName === 'VIDEO' ||
      el.tagName === 'PICTURE'
    ) {
      if (r.width >= 40 && r.height >= 40)
        images.push({
          ...box(r),
          src: (el.currentSrc || el.src || el.poster || '').slice(0, 300),
          natural: [el.naturalWidth || 0, el.naturalHeight || 0],
        })
      continue
    }
    const bg = getComputedStyle(el).backgroundImage
    if (
      bg &&
      bg !== 'none' &&
      /url\(/.test(bg) &&
      r.width >= 40 &&
      r.height >= 40
    )
      images.push({
        ...box(r),
        src: (bg.match(/url\(["']?([^"')]+)/) || [])[1]?.slice(0, 300) || '',
        background: true,
      })
    let own = ''
    const rects = []
    for (const n of el.childNodes)
      if (n.nodeType === 3 && n.textContent.trim()) {
        own += n.textContent.trim() + ' '
        const rg = document.createRange()
        rg.selectNodeContents(n)
        for (const q of rg.getClientRects()) if (q.width > 2) rects.push(q)
      }
    if (
      own.trim().length >= (/^H[1-6]$/.test(el.tagName) ? 1 : 12) &&
      rects.length
    ) {
      const l = Math.min(...rects.map((q) => q.left)),
        t = Math.min(...rects.map((q) => q.top)),
        rr = Math.max(...rects.map((q) => q.right)),
        b = Math.max(...rects.map((q) => q.bottom))
      texts.push({
        ...box({ left: l, top: t, width: rr - l, height: b - t }),
        tag: el.tagName.toLowerCase(),
        size: parseFloat(getComputedStyle(el).fontSize),
        text: own.trim().slice(0, 80),
      })
    }
  }
  const all = [
    ...images.map((b) => ({ ...b, kind: 'img' })),
    ...texts.map((b) => ({ ...b, kind: 'text' })),
  ]
    .filter((b) => b.w > 0.01 && b.h > 0.002)
    .sort((a, b) => a.y - b.y)
  // bands: vertical runs of boxes (a gap of 1.2% of the page or more starts a new band)
  const bands = []
  for (const b of all) {
    const last = bands[bands.length - 1]
    if (last && b.y <= last.y1 + 0.012) {
      last.items.push(b)
      last.y1 = Math.max(last.y1, b.y + b.h)
    } else bands.push({ y0: b.y, y1: b.y + b.h, items: [b] })
  }
  const outBands = bands.map((bd) => {
    // columns: horizontally disjoint groups of boxes, ignoring slivers
    const iv = bd.items.map((b) => [b.x, b.x + b.w]).sort((a, b) => a[0] - b[0])
    const groups = []
    for (const v of iv) {
      const g = groups[groups.length - 1]
      if (g && v[0] < g[1] - 0.02) g[1] = Math.max(g[1], v[1])
      else groups.push([...v])
    }
    const cols = groups.filter((g) => g[1] - g[0] > 0.06).length || 1
    const txt = bd.items.filter((b) => b.kind === 'text'),
      imgs = bd.items.filter((b) => b.kind === 'img')
    const tx = txt.length
      ? txt.reduce((s, b) => s + b.x + b.w / 2, 0) / txt.length
      : 0.5
    return {
      y0: +bd.y0.toFixed(4),
      y1: +bd.y1.toFixed(4),
      cols,
      fullBleed: imgs.some((b) => b.w > 0.9),
      images: imgs.map((b) => ({
        x: +b.x.toFixed(4),
        y: +b.y.toFixed(4),
        w: +b.w.toFixed(4),
        h: +b.h.toFixed(4),
        side: cols >= 2 ? (b.x + b.w / 2 < tx ? 'left' : 'right') : 'inline',
      })),
      textBlocks: txt.length,
    }
  })
  return {
    doc: { w: W, h: H },
    bands: outBands,
    images: images.map((b) => ({
      x: +b.x.toFixed(4),
      y: +b.y.toFixed(4),
      w: +b.w.toFixed(4),
      h: +b.h.toFixed(4),
      src: b.src,
      natural: b.natural,
    })),
    counts: {
      sections: outBands.length,
      images: images.length,
      textBlocks: texts.length,
      multiColumnSections: outBands.filter((b) => b.cols >= 2).length,
    },
  }
}

/**
 * The computed style of the elements a reader notices first, the same on the original and on the clone
 * (pikku ui pages compare runs it on our page): page background, the header, h1/h2/h3, the first paragraph,
 * the primary button or link, and the width of the text column. Colours are left as the browser gives them.
 */
export function extractStyleInPage() {
  // any CSS colour (oklch, oklab, color(), named) as rgb()/rgba(), read back through a 1x1 canvas
  const cv = document.createElement('canvas')
  cv.width = cv.height = 1
  const g = cv.getContext('2d', { willReadFrequently: true })
  const rgb = (c) => {
    if (!c || /^rgba?\(/.test(c) || !g) return c
    g.clearRect(0, 0, 1, 1)
    g.fillStyle = '#000'
    g.fillStyle = c
    g.fillRect(0, 0, 1, 1)
    const [r, gg, b, a] = g.getImageData(0, 0, 1, 1).data
    return a === 255
      ? `rgb(${r}, ${gg}, ${b})`
      : `rgba(${r}, ${gg}, ${b}, ${+(a / 255).toFixed(3)})`
  }
  const clear = (c) =>
    !c ||
    c === 'transparent' ||
    /rgba\([^)]*,\s*0\)$/.test(c) ||
    /\/\s*0\)$/.test(c)
  const vis = (el) => {
    const cs = getComputedStyle(el)
    if (
      cs.display === 'none' ||
      cs.visibility === 'hidden' ||
      parseFloat(cs.opacity) === 0
    )
      return false
    const r = el.getBoundingClientRect()
    return r.width > 4 && r.height > 4
  }
  const chrome =
    'header, nav, footer, [role=banner], [role=navigation], [role=contentinfo], #SITE_HEADER, #SITE_FOOTER'
  const inChrome = (el) => !!el.closest(chrome)
  const bgOf = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const c = getComputedStyle(e).backgroundColor
      if (!clear(c)) return c
    }
    return 'rgb(255, 255, 255)'
  }
  const alignOf = (cs) => {
    const a = cs.textAlign
    return a === 'start'
      ? cs.direction === 'rtl'
        ? 'right'
        : 'left'
      : a === 'end'
        ? cs.direction === 'rtl'
          ? 'left'
          : 'right'
        : a.replace(/^-webkit-/, '')
  }
  const fam = (cs) =>
    cs.fontFamily.split(',')[0].trim().replace(/["']/g, '').toLowerCase()
  const words = (el) =>
    (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()
  // size, weight and colour from the element holding the first words (a site builder puts them on nested spans)
  const textHolder = (el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(); n; n = w.nextNode())
      if (n.textContent.trim() && n.parentElement && vis(n.parentElement))
        return n.parentElement
    return el
  }
  // what is behind the words on screen: the first colour or picture under their centre (scrolled into view to look)
  const behind = (el) => {
    const holder = textHolder(el)
    const rg = document.createRange()
    rg.selectNodeContents(holder)
    holder.scrollIntoView({ block: 'center' })
    const r =
      [...rg.getClientRects()].find((q) => q.width > 2) ||
      holder.getBoundingClientRect()
    const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)),
      y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2))
    for (const e of document.elementsFromPoint(x, y)) {
      if (
        /^(IMG|VIDEO|CANVAS|PICTURE)$/.test(e.tagName) ||
        /^wow-image$|^wix-video$/i.test(e.tagName)
      )
        return 'picture'
      const cs = getComputedStyle(e)
      if (cs.backgroundImage && /url\(/.test(cs.backgroundImage))
        return 'picture'
      if (!clear(cs.backgroundColor)) return rgb(cs.backgroundColor)
    }
    return rgb(bgOf(el))
  }
  // one line of text centred on the page reads as centred, whatever text-align says (a builder centres the box instead)
  const visualAlign = (el, computed) => {
    if (computed === 'center' || computed === 'justify') return computed
    const rg = document.createRange()
    rg.selectNodeContents(el)
    const rects = [...rg.getClientRects()].filter((q) => q.width > 2)
    if (!rects.length || rects.some((q) => Math.abs(q.top - rects[0].top) > 4))
      return computed
    const l = Math.min(...rects.map((q) => q.left)),
      rr = Math.max(...rects.map((q) => q.right))
    return Math.abs((l + rr) / 2 - vw / 2) < vw * 0.03 && rr - l < vw * 0.85
      ? 'center'
      : computed
  }
  const describe = (el) => {
    if (!el) return null
    const cs = getComputedStyle(textHolder(el)),
      own = getComputedStyle(el)
    const weight =
      Number(cs.fontWeight) || (cs.fontWeight === 'bold' ? 700 : 400)
    return {
      text: words(el).slice(0, 60),
      size: Math.round(parseFloat(cs.fontSize) * 10) / 10,
      weight,
      color: rgb(cs.color),
      align: visualAlign(el, alignOf(own)),
      family: fam(cs),
      background: behind(el),
    }
  }
  const first = (sel, ok = () => true) =>
    [...document.querySelectorAll(sel)].find(
      (el) => vis(el) && !inChrome(el) && words(el) && ok(el)
    ) || null
  const vw = document.documentElement.clientWidth || innerWidth,
    docH = Math.max(
      document.documentElement.scrollHeight,
      document.body.scrollHeight
    )
  // the page background: the deepest full-width box with a colour that covers most of the page (or the window, when fixed)
  let pageBg = null,
    depth = -1
  for (const el of [
    document.documentElement,
    document.body,
    ...document.body.querySelectorAll('div, main, section'),
  ]) {
    const cs = getComputedStyle(el)
    if (clear(cs.backgroundColor) || !vis(el)) continue
    const r = el.getBoundingClientRect()
    if (
      r.width < vw * 0.95 ||
      !(
        r.height >= docH * 0.5 ||
        (cs.position === 'fixed' && r.height >= innerHeight * 0.9)
      )
    )
      continue
    let d = 0
    for (let e = el; e; e = e.parentElement) d++
    if (d > depth) {
      depth = d
      pageBg = cs.backgroundColor
    }
  }
  const header =
    [...document.querySelectorAll('header, [role=banner], #SITE_HEADER')].find(
      (el) => vis(el) && el.getBoundingClientRect().width >= vw * 0.8
    ) || null
  let headerBg = null
  if (header) {
    headerBg = getComputedStyle(header).backgroundColor
    if (clear(headerBg)) {
      const r = header.getBoundingClientRect()
      const layer = [...header.querySelectorAll('*')].find((e) => {
        const q = e.getBoundingClientRect()
        return (
          !clear(getComputedStyle(e).backgroundColor) &&
          q.width * q.height >= r.width * r.height * 0.9
        )
      })
      headerBg = layer ? getComputedStyle(layer).backgroundColor : bgOf(header)
    }
  }
  const paras = [...document.querySelectorAll('p')].filter(
    (p) => vis(p) && !inChrome(p) && words(p).length >= 40
  )
  const widths = paras
    .map((p) => Math.round(p.getBoundingClientRect().width))
    .sort((a, b) => a - b)
  const isButton = (el) => {
    const cs = getComputedStyle(el)
    const t = words(el)
    return (
      t.length >= 2 &&
      t.length <= 40 &&
      (!clear(cs.backgroundColor) ||
        (parseFloat(cs.borderTopWidth) >= 1 &&
          !clear(cs.borderTopColor) &&
          el.tagName !== 'INPUT'))
    )
  }
  const button =
    first('button, [role=button], input[type=submit], a', isButton) ||
    first('a[class*=btn i], a[class*=button i], button')
  const btn = describe(button)
  if (btn && button) {
    const cs = getComputedStyle(button)
    if (!clear(cs.backgroundColor)) btn.background = rgb(cs.backgroundColor)
  }
  const elements = {
    h1: describe(first('h1')),
    h2: describe(first('h2')),
    h3: describe(first('h3')),
    p: describe(paras[0] || null),
    button: btn,
  }
  scrollTo(0, 0)
  return {
    viewport: innerWidth,
    pageBackground: rgb(pageBg || bgOf(document.body)),
    header: header
      ? {
          height: Math.round(header.getBoundingClientRect().height),
          background: rgb(headerBg),
        }
      : null,
    contentWidth: widths.length ? widths[Math.floor(widths.length / 2)] : null,
    elements,
  }
}

function extractStructure() {
  const text = (e) => (e.innerText || '').replace(/\s+/g, ' ').trim()
  const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')]
    .map((h) => ({
      level: +h.tagName[1],
      text: text(h),
      size: Math.round(parseFloat(getComputedStyle(h).fontSize)),
    }))
    .filter((h) => h.text)
  const nav = document.querySelector('nav') || document.querySelector('header')
  const menu = nav
    ? [...nav.querySelectorAll('a')].map(text).filter(Boolean)
    : []
  const colours = {},
    fonts = {}
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el),
      r = el.getBoundingClientRect()
    const area = Math.min(r.width * r.height, 2e6) / 1e4
    for (const p of ['backgroundColor', 'color', 'borderTopColor']) {
      const v = cs[p]
      if (v && !/rgba\(0, 0, 0, 0\)|transparent/.test(v))
        colours[v] = (colours[v] || 0) + (p === 'backgroundColor' ? area : 1)
    }
    if (text(el) && el.children.length === 0) {
      const f = cs.fontFamily
        .split(',')[0]
        .trim()
        .replace(/["']/g, '')
        .toLowerCase()
      fonts[f] = (fonts[f] || 0) + 1
    }
  }
  const bps = {}
  for (const sh of document.styleSheets) {
    let rules
    try {
      rules = sh.cssRules
    } catch {
      continue
    }
    for (const r of rules)
      if (r.type === 4 && r.conditionText)
        for (const m of r.conditionText.matchAll(
          /\((min|max)-width:\s*([\d.]+px)/g
        ))
          bps[`${m[1]}-width ${m[2]}`] = (bps[`${m[1]}-width ${m[2]}`] || 0) + 1
  }
  const top = (o, n) =>
    Object.entries(o)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([k, v]) => [k, Math.round(v)])
  return {
    title: document.title,
    description:
      document.querySelector('meta[name=description]')?.content || '',
    menu,
    headings,
    text: text(document.body),
    coloursByUse: top(colours, 14),
    fontsByUse: top(fonts, 6),
    breakpoints: top(bps, 12),
    bodyBackground: getComputedStyle(document.body).backgroundColor,
  }
}

// ---------------------------------------------------------------- capture
/** `chromium` is a playwright `chromium` the caller already has (the pikku CLI passes its own); else playwright-core is loaded. */
async function launch(out, chromium) {
  if (!chromium) {
    const require = createRequire(resolve('.') + '/')
    chromium = require(
      process.env.PLAYWRIGHT_CORE
        ? resolve(process.env.PLAYWRIGHT_CORE)
        : 'playwright-core'
    ).chromium
  }
  const home = resolve(out, '.browser')
  mkdirSync(join(home, 'tmp'), { recursive: true })
  // chromium keeps a unix socket in TMPDIR, and a socket path over 107 characters aborts it: a deep project gets a short tmp
  const tmp =
    join(home, 'tmp').length > 60
      ? mkdtempSync(join(tmpdir(), 'site-capture-'))
      : join(home, 'tmp')
  return chromium.launch({
    executablePath:
      process.env.PIKKU_CHROMIUM ||
      process.env.PLAYWRIGHT_CHROMIUM_PATH ||
      undefined,
    headless: true,
    downloadsPath: join(home, 'downloads'),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    env: {
      ...process.env,
      HOME: home,
      TMPDIR: tmp,
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_CACHE_HOME: join(home, 'cache'),
    },
  })
}

/** What a phone sends: a site that picks its markup by user agent serves its mobile page (and its viewport meta) to it. */
export const PHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
export const PHONE_WIDTH = 600

/**
 * The browser context for one width. Under 600 px it is a phone: an iPhone Safari user agent, isMobile and hasTouch
 * (device scale 1, so screenshot pixels stay CSS pixels). The old desktop user agent with mobile emulation got the
 * desktop markup, which has no viewport meta, so the phone laid it out 980 px wide.
 * A mobile page that fixes its own width (Wix: `width=320`) is scaled up by the phone; `scale` (device scale factor)
 * does the same for the screenshot, so it is `w` pixels wide as on the phone.
 * `viewportMeta` also adds `<meta name=viewport content="width=device-width, initial-scale=1">` before layout when the page has none.
 */
export async function newCaptureContext(
  browser,
  w,
  { viewportMeta = false, phoneUa = true, scale = 1 } = {}
) {
  const phone = w < PHONE_WIDTH
  const ctx = await browser.newContext({
    viewport: { width: w, height: phone ? 844 : 900 },
    userAgent: phone && phoneUa ? PHONE_UA : UA,
    deviceScaleFactor: scale,
    isMobile: phone,
    hasTouch: phone,
  })
  if (phone && viewportMeta)
    await ctx.addInitScript(() => {
      const add = () => {
        if (!document.head || document.querySelector('meta[name=viewport]'))
          return !!document.head
        const m = document.createElement('meta')
        m.name = 'viewport'
        m.content = 'width=device-width, initial-scale=1'
        document.head.prepend(m)
        return true
      }
      if (!add()) {
        const o = new MutationObserver(() => {
          if (add()) o.disconnect()
        })
        o.observe(document, { childList: true, subtree: true })
      }
    })
  return ctx
}

/**
 * A cookie or consent banner over the hero is not part of the page. Click an accept-style button inside an element whose
 * id/class/aria/data attributes mention cookie|consent|gdpr (or a known consent tool); then hide whatever fixed or sticky
 * element still mentions cookie|consent. Returns the text of the button clicked, if any.
 */
export async function dismissConsent(page) {
  const clicked = await page
    .evaluate(() => {
      const RX =
        /cookie|consent|gdpr|onetrust|cookiebot|usercentrics|didomi|cmp-/i
      const ACCEPT =
        /^(accept|agree|allow|i agree|i accept|ok|okay|got it|understood|alle akzeptieren|akzeptieren|zustimmen|accepter|tout accepter|aceptar|accetta)\b/i
      const tag = (el) =>
        [
          el.id,
          el.getAttribute('class'),
          el.getAttribute('aria-label'),
          el.getAttribute('aria-labelledby'),
          el.getAttribute('data-hook'),
          el.getAttribute('data-testid'),
        ]
          .filter(Boolean)
          .join(' ')
      for (const root of document.querySelectorAll('body *')) {
        if (!RX.test(tag(root))) continue
        for (const scope of [root, root.shadowRoot].filter(Boolean))
          for (const b of scope.querySelectorAll(
            'button, a, [role=button], input[type=button], input[type=submit]'
          )) {
            const t = (
              b.innerText ||
              b.value ||
              b.getAttribute('aria-label') ||
              ''
            )
              .replace(/\s+/g, ' ')
              .trim()
            const r = b.getBoundingClientRect()
            if (
              t &&
              t.length <= 40 &&
              ACCEPT.test(t) &&
              r.width > 0 &&
              r.height > 0
            ) {
              b.click()
              return t
            }
          }
      }
      return null
    })
    .catch(() => null)
  if (clicked) await page.waitForTimeout(800)
  await page
    .evaluate(() => {
      const RX = /cookie|consent|gdpr|onetrust|cookiebot|usercentrics|didomi/i
      const tag = (el) =>
        [
          el.id,
          el.getAttribute('class'),
          el.getAttribute('aria-label'),
          el.getAttribute('data-hook'),
          el.getAttribute('data-testid'),
        ]
          .filter(Boolean)
          .join(' ')
      for (const el of document.querySelectorAll('body *')) {
        const cs = getComputedStyle(el)
        if (cs.position !== 'fixed' && cs.position !== 'sticky') continue
        const text = el.innerText || ''
        if (
          RX.test(tag(el)) ||
          (/cookie|consent/i.test(text) &&
            text.length < 1500 &&
            el.getBoundingClientRect().height < innerHeight * 0.6)
        )
          el.style.setProperty('display', 'none', 'important')
      }
    })
    .catch(() => {})
  return clicked
}

/**
 * "Ready" for a screenshot is not the network going quiet (a Wix page never stops asking). It is: the page has loaded,
 * the fonts are in, a consent banner is gone, every lazy picture and section has been scrolled past slowly and has loaded
 * and decoded, the page is back at the top and has stopped changing height. Each wait has a cap (about 45 s in all).
 */
export async function settle(page) {
  await dismissConsent(page)
  await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    const cap = (p, ms) => Promise.race([p, wait(ms)])
    const t0 = Date.now()
    await cap(document.fonts.ready, 5000)
    // lazy pictures: load now, and copy data-src style attributes over a missing or placeholder src
    const eager = () => {
      const placeholder = (v) =>
        !v || v.startsWith('data:') || /blank|placeholder|spacer|lazy/i.test(v)
      for (const img of document.images) {
        if (img.loading === 'lazy') img.loading = 'eager'
        for (const [from, to] of [
          ['data-src', 'src'],
          ['data-lazy-src', 'src'],
          ['data-original', 'src'],
          ['data-srcset', 'srcset'],
          ['data-lazy-srcset', 'srcset'],
        ]) {
          const v = img.getAttribute(from)
          if (v && placeholder(img.getAttribute(to))) img.setAttribute(to, v)
        }
      }
      for (const s of document.querySelectorAll('source[data-srcset]'))
        if (!s.getAttribute('srcset'))
          s.setAttribute('srcset', s.getAttribute('data-srcset'))
      for (const f of document.querySelectorAll('iframe[loading=lazy]'))
        f.loading = 'eager'
    }
    eager()
    // scroll down slowly, a bit more than half a window at a time, so each section enters the view and starts loading
    const step = Math.max(300, Math.round(innerHeight * 0.6))
    for (
      let y = 0;
      y < document.documentElement.scrollHeight && Date.now() - t0 < 25000;
      y += step
    ) {
      scrollTo(0, y)
      await wait(250)
    }
    scrollTo(0, document.documentElement.scrollHeight)
    await wait(500)
    eager()
    await cap(
      Promise.all(
        [...document.images].map((img) =>
          img.complete && img.naturalWidth ? null : img.decode().catch(() => {})
        )
      ),
      8000
    )
    scrollTo(0, 0)
    let last = -1
    for (let i = 0; i < 20; i++) {
      const h = document.documentElement.scrollHeight
      if (h === last) break
      last = h
      await wait(300)
    }
    await wait(1000) // entrance animations of the first sections, started again by the scroll back up
  })
  await dismissConsent(page) // a banner that came in late
}

async function capturePage(browser, out, entry, vps, tiles, opts = {}) {
  const [url, idOverride] = entry.split('|') // `url|id` names the page's id (a clone whose paths differ from the original's)
  const id = idOverride || idOf(url)
  const rec = { id, url, viewports: {} }
  const log = opts.log || console.log
  let structure = null
  const pictures = new Set()
  try {
    writeFileSync(
      join(out, `${id}.html`),
      await (await fetch(url, { headers: { 'user-agent': UA } })).text()
    )
  } catch {}
  for (const w of vps) {
    let ctx = await newCaptureContext(browser, w, opts)
    let page = await ctx.newPage(),
      scale = 1
    try {
      await page
        .goto(url, { waitUntil: 'load', timeout: 45000 })
        .catch(() => {})
      const inner = await page.evaluate(() => innerWidth).catch(() => w)
      if (w < PHONE_WIDTH && inner > 0 && inner < w - 4) {
        // the mobile page lays itself out narrower than the phone and the phone zooms it to fit: photograph it the same way
        await ctx.close()
        scale = w / inner
        ctx = await newCaptureContext(browser, w, { ...opts, scale })
        page = await ctx.newPage()
        await page
          .goto(url, { waitUntil: 'load', timeout: 45000 })
          .catch(() => {})
      }
      await settle(page).catch(() => {})
      const layout = await page.evaluate(extractInPage)
      writeFileSync(
        join(out, `${id}-${w}.layout.json`),
        JSON.stringify({ viewport: w, ...layout })
      )
      writeFileSync(
        join(out, `${id}-${w}.style.json`),
        JSON.stringify(
          {
            ...(await page.evaluate(extractStyleInPage)),
            ...(scale !== 1 ? { scale: +scale.toFixed(4) } : {}),
          },
          null,
          1
        )
      )
      if (!structure) structure = await page.evaluate(extractStructure)
      for (const img of layout.images)
        if (/^https?:/.test(img.src)) pictures.add(img.src)
      await page.screenshot({
        path: join(out, `${id}-${w}.jpg`),
        fullPage: true,
        type: 'jpeg',
        quality: 80,
        animations: 'disabled',
      })
      rec.viewports[w] = {
        ...layout.counts,
        scrollWidth: layout.doc.w,
        ...(scale !== 1 ? { scale: +scale.toFixed(4) } : {}),
      }
      if (tiles)
        makeTiles(
          join(out, `${id}-${w}.jpg`),
          join(out, 'small'),
          `${id}-${w}`,
          w
        )
    } catch (e) {
      rec.viewports[w] = { error: String(e).slice(0, 120) }
    }
    await ctx.close()
  }
  if (structure)
    writeFileSync(
      join(out, `${id}.json`),
      JSON.stringify(
        {
          id,
          url,
          ...structure,
          pictures: [...pictures].map((src) => ({ src, file: null })),
        },
        null,
        1
      )
    )
  log(id, JSON.stringify(rec.viewports))
  return rec
}

// ---------------------------------------------------------------- behaviour (runs once per page, at 1440)
/**
 * What a page relies on and does, read in the browser: fonts that loaded, media and frames, every form with its fields,
 * elements with transitions or animations, storage keys, language links, and elements that open something. Bounded:
 * at most 25 transition signatures, 12 options per field, 8 forms.
 */
export function extractBehaviourInPage() {
  const text = (e) =>
    (e?.innerText || e?.textContent || '').replace(/\s+/g, ' ').trim()
  const vis = (e) => {
    const r = e.getBoundingClientRect()
    const cs = getComputedStyle(e)
    return (
      r.width > 0 &&
      r.height > 0 &&
      cs.visibility !== 'hidden' &&
      cs.display !== 'none'
    )
  }
  const sel = (e) =>
    `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${typeof e.className === 'string' && e.className.trim() ? `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`
  const labelOf = (f) => {
    const by = f.getAttribute('aria-labelledby')
    const named =
      f.getAttribute('aria-label') ||
      (by &&
        by
          .split(/\s+/)
          .map((i) => text(document.getElementById(i)))
          .join(' ')) ||
      (f.id &&
        text(document.querySelector(`label[for="${CSS.escape(f.id)}"]`))) ||
      text(f.closest('label'))
    // a form builder's question (Google Forms) sits in the field's group heading, its placeholder only says "Your answer"
    const group = named
      ? null
      : f.closest('[role=listitem], fieldset, [role=group]')
    const question =
      group &&
      text(group.querySelector('[role=heading], legend, h1, h2, h3, h4'))
    return (
      named ||
      question ||
      f.getAttribute('placeholder') ||
      f.getAttribute('name') ||
      ''
    ).slice(0, 120)
  }
  const field = (f) => {
    const o = {
      tag: f.tagName.toLowerCase(),
      type: f.getAttribute('type') || f.getAttribute('role') || '',
      name: f.getAttribute('name') || '',
      label: labelOf(f),
      required: f.required || f.getAttribute('aria-required') === 'true',
    }
    for (const a of [
      'pattern',
      'minlength',
      'maxlength',
      'min',
      'max',
      'autocomplete',
      'inputmode',
    ])
      if (f.getAttribute(a)) o[a] = f.getAttribute(a)
    if (f.tagName === 'SELECT')
      o.options = [...f.options]
        .slice(0, 12)
        .map((x) => text(x))
        .filter(Boolean)
    // a control beside the field, such as a phone number's country code picker
    const wrap = f.parentElement?.parentElement
    const beside = wrap
      ? [
          ...wrap.querySelectorAll(
            'button, [role=combobox], [role=button], select'
          ),
        ]
          .filter((b) => b !== f)
          .map((b) => text(b) || b.getAttribute('aria-label') || '')
          .filter(Boolean)
          .slice(0, 3)
      : []
    if (beside.length) o.beside = beside
    return o
  }
  const FIELDS =
    'input:not([type=hidden]), select, textarea, [role=combobox], [role=listbox], [role=radiogroup], [role=checkbox], [contenteditable=true]'
  const SUBMIT =
    'button[type=submit], input[type=submit], button:not([type]), [role=button], button'
  let groups = [...document.querySelectorAll('form')]
  // a page builder's form is often no <form>: a box with two or more fields and a button, beside any real form
  for (const b of document.querySelectorAll('button, [role=button]')) {
    if (b.closest('form')) continue
    let box = b.parentElement
    for (let i = 0; box && i < 6; i++, box = box.parentElement)
      if (box.querySelectorAll(FIELDS).length >= 2) {
        if (!groups.some((g) => g.contains(box) || box.contains(g)))
          groups.push(box)
        break
      }
  }
  const forms = groups.slice(0, 8).map((g, i) => {
    g.setAttribute('data-capture-form', String(i))
    const submit = [...g.querySelectorAll(SUBMIT)].filter(vis).pop()
    return {
      index: i,
      selector: sel(g),
      action: g.getAttribute?.('action') || '',
      method: (g.getAttribute?.('method') || '').toLowerCase(),
      fields: [...g.querySelectorAll(FIELDS)]
        .filter((f) => f.type !== 'submit')
        .slice(0, 30)
        .map(field),
      submit: submit ? text(submit) || submit.value || '' : null,
    }
  })
  const motion = new Map()
  for (const e of [...document.querySelectorAll('body *')].slice(0, 4000)) {
    const cs = getComputedStyle(e)
    const t = cs.transitionDuration.split(',').some((d) => parseFloat(d) > 0)
      ? `${cs.transitionProperty} ${cs.transitionDuration} ${cs.transitionTimingFunction}`
      : ''
    const a =
      cs.animationName !== 'none'
        ? `${cs.animationName} ${cs.animationDuration} ${cs.animationIterationCount}`
        : ''
    if (!t && !a) continue
    const key = `${t}|${a}`
    if (!motion.has(key) && motion.size < 25)
      motion.set(key, {
        example: sel(e),
        ...(t ? { transition: t } : {}),
        ...(a ? { animation: a } : {}),
        count: 0,
      })
    if (motion.has(key)) motion.get(key).count++
  }
  const keys = (store) => {
    try {
      return Object.keys(store()).slice(0, 30)
    } catch {
      return []
    }
  }
  const fonts = [...document.fonts]
    .filter((f) => f.status === 'loaded')
    .map((f) => `${f.family.replace(/["']/g, '')} ${f.weight} ${f.style}`)
  const LANG =
    /^(en|de|fr|es|it|nl|pl|english|deutsch|français|español|italiano|nederlands|polski)$/i
  const PAYMENT_HOST =
    /(^|\.)(stripe\.com|paypal\.(com|me)|squareup\.com|square\.link|sumup\.(com|io)|mollie\.com|klarna\.com|gocardless\.com|paddle\.com|lemonsqueezy\.com|gumroad\.com|thrivecart\.com|eventbrite\.[a-z.]+|shop\.app|myshopify\.com)$/i
  const FILE = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|csv|zip|ics|mp3|mp4|epub)$/i
  return {
    lang: document.documentElement.lang || '',
    fonts: [...new Set(fonts)].slice(0, 30),
    media: [...document.querySelectorAll('video, audio, iframe, embed, object')]
      .slice(0, 20)
      .map((m) => ({
        tag: m.tagName.toLowerCase(),
        src: (m.currentSrc || m.src || m.data || '').slice(0, 200),
        title: m.title || '',
      })),
    forms,
    motion: [...motion.values()],
    storage: {
      local: keys(() => localStorage),
      session: keys(() => sessionStorage),
    },
    // links to the site's own other hosts (app., info., shop. of the same registrable domain)
    paymentLinks: [...document.querySelectorAll('a[href]')]
      .map((a) => {
        try {
          return {
            host: new URL(a.href).hostname,
            href: a.href.slice(0, 200),
            text: (a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60),
          }
        } catch {
          return null
        }
      })
      .filter((l) => l && PAYMENT_HOST.test(l.host))
      .slice(0, 20),
    siblingLinks: (() => {
      const base = (h) => {
        const p = h.replace(/^www\./, '').split('.')
        return p
          .slice(/\.(co|com|org|net|ac|gov)\.[a-z]{2}$/.test(h) ? -3 : -2)
          .join('.')
      }
      const own = location.hostname.replace(/^www\./, '')
      const seen = new Map()
      for (const a of document.querySelectorAll('a[href]')) {
        let u
        try {
          u = new URL(a.href)
        } catch {
          continue
        }
        const h = u.hostname.replace(/^www\./, '')
        if (
          !/^https?:$/.test(u.protocol) ||
          h === own ||
          base(h) !== base(own) ||
          seen.has(h)
        )
          continue
        seen.set(h, {
          host: h,
          href: u.href,
          text: (a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60),
        })
      }
      return [...seen.values()].slice(0, 10)
    })(),
    downloads: [...document.querySelectorAll('a[href]')]
      .filter((a) => a.hasAttribute('download') || FILE.test(a.pathname))
      .slice(0, 20)
      .map((a) => ({ text: text(a).slice(0, 80), href: a.href })),
    languageLinks: [
      ...document.querySelectorAll(
        'a[hreflang], link[rel=alternate][hreflang], a'
      ),
    ]
      .filter((a) => a.hreflang || LANG.test(text(a)))
      .slice(0, 10)
      .map((a) => ({
        text: text(a),
        hreflang: a.hreflang || '',
        href: a.href,
      })),
  }
}

/** Computed styles a hover, focus or scroll changes. */
const LOOK = [
  'color',
  'backgroundColor',
  'opacity',
  'transform',
  'textDecorationLine',
  'boxShadow',
  'borderColor',
  'outlineStyle',
  'outlineColor',
  'position',
  'top',
  'height',
]
const lookOf = (page, n) =>
  page
    .evaluate(
      ([n, props]) => {
        const e = document.querySelector(`[data-capture-probe="${n}"]`)
        if (!e) return null
        const cs = getComputedStyle(e)
        return Object.fromEntries(props.map((p) => [p, cs[p]]))
      },
      [n, LOOK]
    )
    .catch(() => null)
const changed = (a, b) =>
  a && b
    ? Object.fromEntries(
        Object.keys(a)
          .filter((k) => a[k] !== b[k])
          .map((k) => [k, [a[k], b[k]]])
      )
    : {}

/**
 * A link that changes a shop's state when opened: a cart, checkout or order path, or a query that adds to or removes
 * from a cart or wishlist (WooCommerce `?add-to-cart=`, `?remove_item=` and their kind). Never opened by the capture.
 */
export const CHANGES_STATE =
  /^(\/[a-z]{2}(-[a-z]{2})?)?\/(buy|checkouts?|cart|basket|warenkorb|kasse)(\/|$)|[?&](add[-_]to[-_]cart|remove[-_]item|undo[-_]item|add[-_]to[-_]wishlist|remove[-_]from[-_]wishlist|empty[-_]cart|wc-ajax|add-to-basket)=/i
const changesState = (href) => {
  try {
    const u = new URL(href)
    return CHANGES_STATE.test(u.pathname + u.search)
  } catch {
    return false
  }
}

/** A link or button that starts a visitor's flow: booking, tickets, buying, enrolling, applying, signing in or up. */
const ACTION =
  /^((jetzt )?(book( now| a| your)?|enrol+( now)?|get tickets?|tickets?|buy( now)?|register|sign ?up|sign ?in|log ?in|apply( here| now)?|subscribe|join( now)?|checkout|reserve|buchen|termin buchen|anmelden|einloggen|registrieren|bewerben|abonnieren|mitglied werden|reservieren))\b/i

/** A link to a hosted form service starts a flow whatever its words say. */
const FORM_LINK =
  /(^|\.)(forms\.gle|typeform\.com|tally\.so|jotform\.com|forms\.office\.com|form\.jotform\.com)$|^docs\.google\.com$/i
const FORM_PATH = /\/(viewform|formResponse)\b/i

/**
 * Waits for a step, page or frame, to finish rendering: the network quiet (a page), then its text length and number of
 * fields the same across two polls half a second apart. Bounded by `maxMs`, so a page that never stops changing is
 * read as it is then.
 */
async function settleStep(target, maxMs = 10000) {
  const until = Date.now() + maxMs
  if (target.waitForLoadState)
    await target
      .waitForLoadState('networkidle', { timeout: Math.min(5000, maxMs) })
      .catch(() => {})
  const look = () =>
    target
      .evaluate(
        () =>
          `${document.body?.innerText.length ?? 0}|${document.querySelectorAll('input, select, textarea, [role=combobox]').length}`
      )
      .catch(() => '')
  let last = await look(),
    same = 0
  while (Date.now() < until && same < 2) {
    await new Promise((r) => setTimeout(r, 500))
    const now = await look()
    same = now === last && now !== '' ? same + 1 : 0
    last = now
  }
}

/** Where a flow's first step lands and what it asks for: address, title, text, choices, forms and frames. */
const describeStep = async (p) => {
  await settleStep(p)
  const step = {
    url: p.url(),
    ...(await p.evaluate(extractFrameInPage).catch(() => ({}))),
  }
  step.forms = (
    (await p.evaluate(extractBehaviourInPage).catch(() => null))?.forms || []
  ).map(({ index, ...f }) => f)
  step.frames = p
    .frames()
    .filter((f) => f !== p.mainFrame() && /^https?:/.test(f.url()))
    .map((f) => f.url().slice(0, 200))
    .slice(0, 6)
  return step
}

/**
 * The first step of each flow a page offers (up to six links or buttons whose words start one: Book, Enroll, Get
 * Tickets, Buy, Apply, Log In, Subscribe...), opened read-only: a link is opened in a page of its own, on or off the
 * site (a hosted form), a button is clicked where it is (a sign-in or checkout dialog). While a button is clicked every
 * request that is not a GET is held back; nothing is filled in or sent, and a flow already opened from an earlier page
 * is not opened again.
 */
async function probeActions(page, seen) {
  const ctx = page.context()
  const marked = await page
    .evaluate(
      ([rx, formHost, formPath, stateRx]) => {
        const ACTION = new RegExp(rx, 'i'),
          FORM_HOST = new RegExp(formHost, 'i'),
          FORM_URL = new RegExp(formPath, 'i'),
          STATE = new RegExp(stateRx, 'i')
        const state = (e) => {
          try {
            const u = new URL(e.href)
            return e.tagName === 'A' && STATE.test(u.pathname + u.search)
          } catch {
            return false
          }
        }
        let opened = 0
        const formLink = (e) => {
          try {
            const u = new URL(e.href)
            return FORM_HOST.test(u.hostname) || FORM_URL.test(u.pathname)
          } catch {
            return false
          }
        }
        const text = (e) =>
          (e.innerText || e.getAttribute('aria-label') || '')
            .replace(/\s+/g, ' ')
            .trim()
        const vis = (e) => {
          const r = e.getBoundingClientRect()
          return r.width > 0 && r.height > 0
        }
        const out = []
        for (const e of document.querySelectorAll('a, button, [role=button]')) {
          const t = text(e)
          const form = e.tagName === 'A' && formLink(e)
          if (!vis(e) || !(form || (t && t.length <= 40 && ACTION.test(t))))
            continue
          // up to six flows are opened a page; a link that would change a cart is only recorded, so it takes no place
          if (!state(e) && opened++ >= 6) continue
          const n = out.length
          e.setAttribute('data-capture-action', String(n))
          out.push({
            n,
            text: t.slice(0, 80),
            href: e.tagName === 'A' ? e.href : '',
          })
        }
        return out
      },
      [ACTION.source, FORM_LINK.source, FORM_PATH.source, CHANGES_STATE.source]
    )
    .catch(() => [])
  const hold = (route) =>
    route.request().method() === 'GET' ? route.continue() : route.abort()
  const lang = (
    await page.evaluate(() => document.documentElement.lang).catch(() => '')
  ).trim()
  const found = []
  for (const m of marked) {
    const sig = `action|${m.text.toLowerCase()}|${m.href ? new URL(m.href).pathname.replace(/[^/]+$/, '') : ''}`
    if (seen.has(sig)) continue
    seen.add(sig)
    const row = { text: m.text, ...(m.href ? { href: m.href } : {}) }
    // a cart, checkout or add-to-cart link would change the live shop: recorded, never opened
    if (m.href && changesState(m.href)) {
      found.push({
        ...row,
        notOpened: 'opening it would change a cart or order on the live site',
      })
      continue
    }
    try {
      if (m.href && /^https?:/.test(m.href) && new URL(m.href).hash === '') {
        // opening a link fills in and sends nothing, and the step's own reads may be POSTs (a booking widget's): not held.
        // It opens in the site's own language, so a hosted form (Google Forms answers by Accept-Language) reads as the site's visitors see it.
        const own = lang
          ? await ctx
              .browser()
              ?.newContext({
                locale: lang,
                extraHTTPHeaders: { 'accept-language': lang },
              })
              .catch(() => null)
          : null
        const other = await (own ?? ctx).newPage()
        try {
          await other.goto(m.href, {
            waitUntil: 'domcontentloaded',
            timeout: 30000,
          })
          // Google Forms picks its language from where the request comes from, not Accept-Language: it takes `hl`
          const landed = new URL(other.url())
          if (
            lang &&
            FORM_PATH.test(landed.pathname) &&
            !landed.searchParams.has('hl')
          ) {
            landed.searchParams.set('hl', lang)
            await other.goto(landed.href, {
              waitUntil: 'domcontentloaded',
              timeout: 30000,
            })
          }
          row.step = await describeStep(other)
        } finally {
          await (own ?? other).close().catch(() => {})
        }
      } else {
        await page.route('**/*', hold)
        const url = page.url(),
          before = await page
            .evaluate(() => document.body.innerText.length)
            .catch(() => 0)
        try {
          await page
            .locator(`[data-capture-action="${m.n}"]`)
            .click({ timeout: 3000 })
          row.step = await describeStep(page)
          row.step.textAdded =
            (await page
              .evaluate(() => document.body.innerText.length)
              .catch(() => 0)) - before
          if (page.url() !== url)
            await page.goBack({ timeout: 15000 }).catch(() => {})
          else await page.keyboard.press('Escape').catch(() => {})
        } finally {
          await page.unroute('**/*', hold)
        }
      }
    } catch (e) {
      row.error = String(e.message || e)
        .split('\n')[0]
        .slice(0, 160)
    }
    found.push(row)
  }
  return found
}

/**
 * Hover and focus on the first links, buttons and fields, open what says it opens (aria-expanded, details, a menu
 * button), and scroll the page past its header: each with the styles before and after, and for an opener a picture of
 * the window before and after under interactions/. Something already probed on an earlier page (the same tag, text and
 * class: a shared header) is not probed again. Nothing is followed off the page.
 */
async function probeInteractions(page, out, id, seen) {
  const marked = await page
    .evaluate(() => {
      const text = (e) =>
        (e.innerText || e.getAttribute('aria-label') || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 60)
      const vis = (e) => {
        const r = e.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && r.top < innerHeight * 3
      }
      const sig = (e) =>
        `${e.tagName}|${text(e)}|${typeof e.className === 'string' ? e.className : ''}`
      const pick = (q, n) =>
        [...document.querySelectorAll(q)].filter(vis).slice(0, n)
      const out = []
      let k = 0
      const mark = (e, kind) => {
        e.setAttribute('data-capture-probe', String(k))
        out.push({
          n: k++,
          kind,
          what: `${e.tagName.toLowerCase()} "${text(e)}"`,
          sig: `${kind}|${sig(e)}`,
        })
      }
      for (const e of pick(
        'nav a, header a, a[class*=button i], a[class*=btn i], button',
        6
      ))
        mark(e, 'hover')
      for (const e of pick('input:not([type=hidden]), textarea, select', 2))
        mark(e, 'focus')
      for (const e of pick(
        '[aria-expanded=false], details > summary, [aria-haspopup]:not(a[href]:not([href="#"]))',
        4
      ))
        mark(e, 'open')
      const header = [
        ...document.querySelectorAll('header, [role=banner], #SITE_HEADER'),
      ].find(vis)
      if (header) mark(header, 'scroll')
      return out
    })
    .catch(() => [])
  const found = []
  for (const m of marked) {
    if (seen.has(m.sig)) continue
    seen.add(m.sig)
    const probe = page.locator(`[data-capture-probe="${m.n}"]`)
    const before = await lookOf(page, m.n)
    const row = { kind: m.kind, what: m.what }
    try {
      if (m.kind === 'hover') {
        await probe.hover({ timeout: 3000 })
        await page.waitForTimeout(500)
      } else if (m.kind === 'focus') {
        await probe.focus({ timeout: 3000 })
        await page.waitForTimeout(300)
      } else if (m.kind === 'scroll') {
        await page.evaluate(() => scrollTo(0, 1200))
        await page.waitForTimeout(800)
      } else {
        const url = page.url(),
          visible = async () =>
            page.evaluate(() => document.body.innerText.length)
        const shot = (when) =>
          join('interactions', `${id}-open-${m.n}-${when}.jpg`)
        mkdirSync(join(out, 'interactions'), { recursive: true })
        const textBefore = await visible()
        await page.screenshot({
          path: join(out, shot('before')),
          type: 'jpeg',
          quality: 60,
        })
        await probe.click({ timeout: 3000 })
        await page.waitForTimeout(700)
        if (page.url() !== url) {
          row.navigatesTo = page.url()
          await page.goBack({ timeout: 15000 }).catch(() => {})
        } else {
          await page.screenshot({
            path: join(out, shot('after')),
            type: 'jpeg',
            quality: 60,
          })
          row.expanded = await probe
            .getAttribute('aria-expanded')
            .catch(() => null)
          row.textAdded = (await visible()) - textBefore
          row.pictures = [shot('before'), shot('after')]
          await page.keyboard.press('Escape').catch(() => {})
        }
      }
      const after = await lookOf(page, m.n)
      row.changes = changed(before, after)
      if (m.kind === 'scroll') await page.evaluate(() => scrollTo(0, 0))
      await page.mouse.move(0, 0)
    } catch (e) {
      row.error = String(e.message || e)
        .split('\n')[0]
        .slice(0, 120)
    }
    found.push(row)
  }
  return found
}

/**
 * The submit of each form, sent nowhere: every request that is not a GET is held back while the empty form is
 * submitted, so the capture records where it would post and which fields (names only, no values), and what the page
 * says about the empty fields. A form that submits by GET is not submitted.
 */
async function probeForms(page, forms, target = page) {
  const out = []
  for (const f of forms) {
    if (f.method === 'get' || f.submit === null) {
      out.push({ index: f.index, submitted: false })
      continue
    }
    const held = []
    const hold = (route) => {
      const r = route.request()
      if (r.method() === 'GET') return route.continue()
      let fields = []
      try {
        const body = r.postData() || ''
        fields = body.trim().startsWith('{')
          ? Object.keys(JSON.parse(body))
          : [...new URLSearchParams(body).keys()]
      } catch {}
      const u = new URL(r.url())
      held.push({
        method: r.method(),
        host: u.host,
        path: u.pathname.slice(0, 120),
        contentType: r.headers()['content-type'] || '',
        fields: fields.slice(0, 30),
      })
      return route.abort()
    }
    await page.route('**/*', hold)
    const url = target.url()
    try {
      const form = target.locator(`[data-capture-form="${f.index}"]`)
      const button = form
        .locator(
          'button[type=submit], input[type=submit], button, [role=button]'
        )
        .last()
      await button.click({ timeout: 3000 })
      await page.waitForTimeout(1500)
      const said = await target
        .evaluate((i) => {
          const g = document.querySelector(`[data-capture-form="${i}"]`)
          if (!g) return null
          const text = (e) =>
            (e.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 160)
          const invalid = [...g.querySelectorAll('input, select, textarea')]
            .filter(
              (f) =>
                (f.form && f.matches(':invalid')) ||
                f.getAttribute('aria-invalid') === 'true'
            )
            .map((f) => ({
              name: f.name || f.id || '',
              message: f.validationMessage || '',
            }))
          const messages = [
            ...document.querySelectorAll(
              '[role=alert], [aria-live], [class*=error i], [class*=invalid i]'
            ),
          ]
            .map(text)
            .filter(Boolean)
          return {
            invalid: invalid.slice(0, 20),
            messages: [...new Set(messages)].slice(0, 10),
          }
        }, f.index)
        .catch(() => null)
      const shown = said && (said.invalid.length || said.messages.length)
      // what the page says about an empty form, or that it could not say: the check is the server's answer to the held request
      const validation = shown
        ? 'in the page'
        : held.length
          ? 'server-side, not observable without a POST'
          : 'none seen'
      out.push({
        index: f.index,
        submitted: true,
        wouldSend: held,
        ...(said || {}),
        validation,
        ...(target.url() !== url ? { navigatedTo: target.url() } : {}),
      })
      if (target === page && page.url() !== url)
        await page.goBack({ timeout: 15000 }).catch(() => {})
    } catch (e) {
      out.push({
        index: f.index,
        error: String(e.message || e)
          .split('\n')[0]
          .slice(0, 120),
      })
    }
    await page.unroute('**/*', hold)
  }
  return out
}

/** What a visitor sees and can choose in an embedded frame: its title, first heading, text and the choices it offers. */
export function extractFrameInPage() {
  const text = (e) => (e?.innerText || '').replace(/\s+/g, ' ').trim()
  const vis = (e) => {
    const r = e.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }
  const choices = [
    ...document.querySelectorAll(
      'button, a[href], [role=button], [role=option], [role=tab], label'
    ),
  ]
    .filter(vis)
    .map((e) => (text(e) || e.getAttribute('aria-label') || '').slice(0, 100))
    .filter(Boolean)
  return {
    title: document.title,
    heading: text(document.querySelector('h1, h2, h3')).slice(0, 200),
    text: text(document.body).slice(0, 1500),
    choices: [...new Set(choices)].slice(0, 40),
  }
}

/**
 * Every embedded frame of the page (a booking tool, a hosted form, a map), opened where it is, read-only: its address,
 * title, text and choices, its forms with their fields, an empty submit with every non-GET request held back, and the
 * hosts the frame itself loads from. At most six frames a page.
 */
async function captureFrames(page, requests) {
  const out = []
  for (const frame of page.frames()) {
    if (frame === page.mainFrame() || !/^https?:/.test(frame.url())) continue
    if (out.length >= 6) break
    const f = { src: frame.url().slice(0, 300) }
    try {
      await settleStep(frame)
      Object.assign(f, await frame.evaluate(extractFrameInPage))
      const inner = await frame
        .evaluate(extractBehaviourInPage)
        .catch(() => null)
      f.forms = inner?.forms || []
      f.submits = await probeForms(page, f.forms, frame)
    } catch (e) {
      f.error = String(e.message || e)
        .split('\n')[0]
        .slice(0, 160)
    }
    const hosts = {}
    for (const r of requests)
      if (r.frame === frame) {
        try {
          const h = new URL(r.url).hostname
          hosts[h] = (hosts[h] || 0) + 1
        } catch {}
      }
    f.hosts = hosts
    out.push(f)
  }
  return out
}

const HEADERS = [
  'server',
  'x-powered-by',
  'content-security-policy',
  'strict-transport-security',
  'cache-control',
  'x-frame-options',
  'link',
]

/**
 * One page's behaviour, at 1440: where it loads from (hosts, by request type), its redirects and response headers,
 * console messages and script errors, cookies (names and domains, never values) and storage keys, the accessibility
 * tree (first 6000 characters), fonts and media, its forms and what an empty submit does, and its interactions.
 * Written to <id>.behaviour.json; `seen` carries what earlier pages already probed.
 */
export async function captureBehaviour(
  browser,
  out,
  entry,
  seen = new Set(),
  opts = {}
) {
  const [url, idOverride] = entry.split('|')
  const id = idOverride || idOf(url)
  const ctx = await newCaptureContext(browser, 1440, opts)
  const page = await ctx.newPage()
  const requests = [],
    consoleLines = [],
    errors = []
  page.on('request', (r) => {
    const frame = (() => {
      try {
        return r.frame()
      } catch {
        return null
      }
    })()
    requests.push({
      url: r.url(),
      type: r.resourceType(),
      method: r.method(),
      frame,
      main: frame === page.mainFrame(),
    })
  })
  page.on('console', (m) => {
    if (consoleLines.length < 30 && m.type() !== 'debug')
      consoleLines.push(`${m.type()}: ${m.text().slice(0, 200)}`)
  })
  page.on('pageerror', (e) => {
    if (errors.length < 20) errors.push(String(e.message || e).slice(0, 200))
  })
  const rec = { id, url }
  try {
    const res = await page
      .goto(url, { waitUntil: 'load', timeout: 45000 })
      .catch(() => null)
    const redirects = []
    for (let r = res?.request().redirectedFrom(); r; r = r.redirectedFrom())
      redirects.unshift(r.url())
    const headers = res ? await res.allHeaders().catch(() => ({})) : {}
    rec.status = res?.status() ?? null
    rec.redirects = redirects
    rec.headers = Object.fromEntries(
      HEADERS.filter((h) => headers[h]).map((h) => [
        h,
        headers[h].slice(0, 300),
      ])
    )
    rec.setsCookies = [
      ...new Set(
        (headers['set-cookie'] || '')
          .split('\n')
          .map((c) => c.split('=')[0].trim())
          .filter(Boolean)
      ),
    ]
    await settle(page).catch(() => {})
    Object.assign(
      rec,
      await page
        .evaluate(extractBehaviourInPage)
        .catch((e) => ({ error: String(e).slice(0, 120) }))
    )
    rec.cookies = (await ctx.cookies()).map((c) => ({
      name: c.name,
      domain: c.domain,
      session: c.expires === -1,
      httpOnly: c.httpOnly,
    }))
    rec.accessibility = (
      (await page
        .locator('body')
        .ariaSnapshot({ timeout: 10000 })
        .catch(() => '')) || ''
    ).slice(0, 6000)
    rec.interactions = await probeInteractions(page, out, id, seen)
    rec.actions = await probeActions(page, seen)
    rec.submits = await probeForms(page, rec.forms || [])
    rec.frames = await captureFrames(page, requests)
  } catch (e) {
    rec.error = String(e.message || e)
      .split('\n')[0]
      .slice(0, 200)
  }
  await ctx.close()
  const own = new URL(url).hostname.replace(/^www\./, '')
  const hosts = {}
  for (const r of requests) {
    let h
    try {
      h = new URL(r.url).hostname
    } catch {
      continue
    }
    if (!/^https?:/.test(r.url)) continue
    const e = (hosts[h] ||= {
      requests: 0,
      types: {},
      thirdParty: h.replace(/^www\./, '') !== own && !h.endsWith(`.${own}`),
    })
    e.requests++
    e.types[r.type] = (e.types[r.type] || 0) + 1
    if (r.main) e.page = true
  }
  rec.hosts = hosts
  rec.console = consoleLines
  rec.scriptErrors = errors
  writeFileSync(join(out, `${id}.behaviour.json`), JSON.stringify(rec, null, 1))
  return rec
}

/**
 * The site's behaviour across its pages, for a person and the planning agent: robots.txt and its sitemaps, every
 * outside host with the pages that load it and what it loads, every form, cookies, fonts, media, interactions,
 * language links and pages with script errors. Written to behaviour.json beside the pages.
 */
/**
 * The site's own other hosts its pages link to (an app., info. or shop. sub-domain): the first page of each, up to four,
 * opened once, read-only and without signing in, with its title and whether it shows a sign-in, a shop or forms. A
 * person decides whether they are part of the rebuild.
 */
async function captureSiblings(browser, recs, opts = {}) {
  const hosts = new Map()
  for (const r of recs)
    for (const l of r.siblingLinks || [])
      if (!hosts.has(l.host)) hosts.set(l.host, { ...l, pages: [] })
  for (const r of recs)
    for (const l of r.siblingLinks || []) {
      const h = hosts.get(l.host)
      if (h.pages.length < 6 && !h.pages.includes(r.id)) h.pages.push(r.id)
    }
  const out = []
  for (const h of [...hosts.values()]
    .filter((h) => !changesState(h.href))
    .slice(0, 4)) {
    const ctx = await newCaptureContext(browser, 1440, opts)
    const page = await ctx.newPage()
    const row = { host: h.host, linkedAs: h.text, from: h.pages, url: h.href }
    try {
      await page.goto(h.href, { waitUntil: 'domcontentloaded', timeout: 30000 })
      const step = await describeStep(page)
      const words = `${step.text || ''} ${(step.choices || []).join(' ')}`
      Object.assign(row, {
        url: step.url,
        title: step.title,
        heading: step.heading,
        signIn:
          step.forms.some((f) => f.fields.some((x) => x.type === 'password')) ||
          /\b(log ?in|sign ?in|anmelden|einloggen)\b/i.test(words),
        shop: /\b(cart|checkout|basket|warenkorb|kasse|add to cart|in den warenkorb)\b/i.test(
          words
        ),
        forms: step.forms.length,
      })
    } catch (e) {
      row.error = String(e.message || e)
        .split('\n')[0]
        .slice(0, 160)
    }
    await ctx.close()
    out.push(row)
  }
  return out
}

const LEGAL_PATH =
  /(legal|privacy|polic|terms|agreement|cookie|webapps\/mpp\/ua)/i

/** Payment providers by the hosts they use. */
const PAYMENT_PROVIDERS = [
  ['Stripe', /(^|\.)stripe\.(com|network)$/i],
  ['PayPal', /(^|\.)(paypal\.(com|me)|paypalobjects\.com)$/i],
  ['Square', /(^|\.)(squareup\.com|square\.link|squarecdn\.com)$/i],
  ['SumUp', /(^|\.)sumup\.(com|io)$/i],
  ['Mollie', /(^|\.)mollie\.com$/i],
  ['Klarna', /(^|\.)klarna(cdn)?\.(com|net)$/i],
  ['GoCardless', /(^|\.)gocardless\.com$/i],
  ['Paddle', /(^|\.)paddle\.(com|net)$/i],
  ['Lemon Squeezy', /(^|\.)lemonsqueezy\.com$/i],
  ['Gumroad', /(^|\.)gumroad\.com$/i],
  ['ThriveCart', /(^|\.)thrivecart\.com$/i],
  ['Eventbrite', /(^|\.)eventbrite\.[a-z.]+$/i],
  ['Shopify', /(^|\.)(shop\.app|myshopify\.com|shopify\.com)$/i],
]

/**
 * The payment providers the site's own pages use: a provider's links on a page, or its scripts and requests from the
 * page itself. A provider that only loads inside another provider's embedded frame (Stripe inside a booking tool) is not
 * listed: the site does not take that payment itself.
 */
export function paymentsOf(recs) {
  const found = new Map()
  const note = (provider, page, what) => {
    const p = found.get(provider) || {
      provider,
      hosts: [],
      links: [],
      pages: [],
    }
    found.set(provider, p)
    if (!p.pages.includes(page) && p.pages.length < 6) p.pages.push(page)
    what(p)
  }
  for (const r of recs) {
    for (const [h, e] of Object.entries(r.hosts || {}))
      if (e.page)
        for (const [name, rx] of PAYMENT_PROVIDERS)
          if (rx.test(h))
            note(name, r.id, (p) => {
              if (!p.hosts.includes(h)) p.hosts.push(h)
            })
    // a link to a provider's legal pages (a privacy policy, its terms) is a reference, not a payment
    for (const l of (r.paymentLinks || []).filter(
      (l) => !LEGAL_PATH.test(new URL(l.href).pathname)
    ))
      for (const [name, rx] of PAYMENT_PROVIDERS)
        if (rx.test(l.host))
          note(name, r.id, (p) => {
            if (p.links.length < 5 && !p.links.some((x) => x.href === l.href))
              p.links.push({ href: l.href, text: l.text })
          })
  }
  return [...found.values()]
}

export async function summariseBehaviour(out, root, recs, siblings = []) {
  const base = new URL(root).origin
  let robots = ''
  try {
    const r = await fetch(`${base}/robots.txt`, {
      headers: { 'user-agent': UA },
    })
    if (r.ok) robots = (await r.text()).slice(0, 3000)
  } catch {}
  const hosts = {},
    cookies = {},
    fonts = new Set(),
    media = new Set(),
    langs = new Map(),
    downloads = new Map()
  for (const r of recs) {
    for (const [h, e] of Object.entries(r.hosts || {})) {
      const s = (hosts[h] ||= {
        thirdParty: e.thirdParty,
        pages: [],
        types: {},
      })
      s.pages.push(r.id)
      for (const [t, n] of Object.entries(e.types))
        s.types[t] = (s.types[t] || 0) + n
    }
    for (const c of r.cookies || []) cookies[`${c.name}@${c.domain}`] = c
    for (const f of r.fonts || []) fonts.add(f)
    for (const m of r.media || []) media.add(`${m.tag} ${m.src}`)
    for (const l of r.languageLinks || []) langs.set(l.href, l)
    for (const d of r.downloads || [])
      downloads.set(d.href, {
        ...d,
        pages: [...(downloads.get(d.href)?.pages || []), r.id].slice(0, 6),
      })
  }
  const summary = {
    site: base,
    robots,
    sitemaps: [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]),
    outsideHosts: Object.fromEntries(
      Object.entries(hosts)
        .filter(([, e]) => e.thirdParty)
        .map(([h, e]) => [
          h,
          {
            pages:
              e.pages.length <= 6
                ? e.pages
                : [...e.pages.slice(0, 5), `and ${e.pages.length - 5} more`],
            types: e.types,
          },
        ])
    ),
    // a form every page shares (a newsletter box in the footer) is listed once, with the pages it is on
    forms: [
      ...recs
        .flatMap((r) =>
          (r.forms || []).map((f) => ({
            page: r.id,
            ...f,
            submit: {
              label: f.submit,
              ...(r.submits || []).find((s) => s.index === f.index),
            },
          }))
        )
        .reduce((all, f) => {
          const key = JSON.stringify([
            f.fields.map((x) => [x.type, x.name, x.label]),
            f.submit.label,
          ])
          const seen = all.get(key)
          if (seen) seen.pages.push(f.page)
          else all.set(key, { ...f, pages: [f.page] })
          return all
        }, new Map())
        .values(),
    ].map((f) => ({
      ...f,
      pages:
        f.pages.length <= 6
          ? f.pages
          : [...f.pages.slice(0, 5), `and ${f.pages.length - 5} more`],
    })),
    cookies: Object.values(cookies),
    fonts: [...fonts],
    media: [...media],
    languageLinks: [...langs.values()],
    downloads: [...downloads.values()],
    siblings,
    payments: paymentsOf(recs),
    actions: recs.flatMap((r) =>
      (r.actions || []).map((a) => ({ page: r.id, ...a }))
    ),
    interactions: recs.flatMap((r) =>
      (r.interactions || [])
        .filter(
          (i) =>
            i.error || Object.keys(i.changes || {}).length || i.kind === 'open'
        )
        .map((i) => ({ page: r.id, ...i }))
    ),
    motion: [
      ...new Map(
        recs
          .flatMap((r) => r.motion || [])
          .map((m) => [`${m.transition}|${m.animation}`, m])
      ).values(),
    ].slice(0, 25),
    frames: recs.flatMap((r) =>
      (r.frames || []).map((f) => ({ page: r.id, ...f }))
    ),
    scriptErrors: recs
      .filter((r) => r.scriptErrors?.length)
      .map((r) => ({ page: r.id, errors: r.scriptErrors.slice(0, 3) })),
    redirects: recs
      .filter((r) => r.redirects?.length)
      .map((r) => ({ page: r.id, from: r.redirects })),
  }
  writeFileSync(join(out, 'behaviour.json'), JSON.stringify(summary, null, 1))
  return summary
}

/**
 * Pages are independent, so `jobs` of them are captured at once (default 4); capture.json keeps the order of the list.
 * The behaviour of every page comes first (captureBehaviour, then behaviour.json; skipped with `opts.behaviour === false`),
 * because it is quick and the plan is written from it, then the screenshots and layout at each width.
 * Then the pictures are downloaded (unless `opts.pictures === false`). `opts.chromium`: a playwright chromium to launch.
 */
/**
 * Runs in the page: what the page says, in the order it says it, as blocks. Only
 * what a visitor sees (the page's own area, not its header and footer), so the
 * rebuilt site can keep it as data instead of anyone typing it in again.
 */
export function extractContentInPage() {
  const root = document.querySelector('main') || document.body
  const SKIP = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'SVG',
    'TEMPLATE',
    'IFRAME',
    'NAV',
    'HEADER',
    'FOOTER',
    'SELECT',
    'TEXTAREA',
  ])
  // A header, footer or menu built from divs, and the labels of a form, are the frame's wording (messages), not page content.
  const chrome = (el) =>
    ['banner', 'contentinfo', 'navigation'].includes(
      el.getAttribute('role') || ''
    ) || el.tagName.toUpperCase() === 'LABEL'
  const hidden = (el) => {
    if (el.getAttribute('aria-hidden') === 'true' || el.hidden) return true
    const style = getComputedStyle(el)
    return style.display === 'none' || style.visibility === 'hidden'
  }
  const clean = (text) => text.replace(/[​﻿]/g, '').replace(/\s+/g, ' ').trim()
  const address = (el) => {
    const href = el.getAttribute('href')
    if (!href || href.startsWith('javascript:')) return null
    try {
      return new URL(href, document.baseURI).href
    } catch {
      return null
    }
  }
  /** An element's words, its links and emphasis kept as Markdown. */
  const inline = (el) => {
    let out = ''
    for (const node of el.childNodes) {
      if (node.nodeType === 3) out += node.textContent
      else if (
        node.nodeType === 1 &&
        !SKIP.has(node.tagName.toUpperCase()) &&
        !hidden(node)
      ) {
        const tag = node.tagName
        if (tag === 'BR') out += '\n'
        else if (tag === 'A' && address(node) && clean(node.textContent))
          out += `[${clean(inline(node))}](${address(node)})`
        else if ((tag === 'STRONG' || tag === 'B') && clean(node.textContent))
          out += `**${clean(inline(node))}**`
        else if ((tag === 'EM' || tag === 'I') && clean(node.textContent))
          out += `*${clean(inline(node))}*`
        else out += inline(node)
      }
    }
    return out
  }
  const text = (el) =>
    inline(el).split('\n').map(clean).filter(Boolean).join('\n')
  const blocks = []
  const push = (block) => {
    const last = blocks[blocks.length - 1]
    if (last && JSON.stringify(last) === JSON.stringify(block)) return
    blocks.push(block)
  }
  const BLOCKS =
    'h1,h2,h3,h4,h5,h6,p,ul,ol,div,section,article,figure,blockquote,table,form'
  const walk = (el) => {
    const tag = el.tagName.toUpperCase()
    if (SKIP.has(tag) || chrome(el) || hidden(el)) return
    if (/^H[1-6]$/.test(tag)) {
      const said = text(el)
      if (said) push({ type: 'heading', level: Number(tag[1]), text: said })
      return
    }
    if (tag === 'IMG') {
      const src =
        el.currentSrc || el.getAttribute('src') || el.getAttribute('data-src')
      if (src && !src.startsWith('data:'))
        push({
          type: 'image',
          src: new URL(src, document.baseURI).href,
          alt: el.alt || '',
        })
      return
    }
    if (tag === 'UL' || tag === 'OL') {
      const items = [...el.children]
        .filter((child) => child.tagName === 'LI' && !hidden(child))
        .map(text)
        .filter(Boolean)
      if (items.length) push({ type: 'list', ordered: tag === 'OL', items })
      for (const img of el.querySelectorAll('img')) walk(img)
      return
    }
    if (tag === 'A' && !el.querySelector(BLOCKS)) {
      const label = clean(el.textContent) || el.getAttribute('aria-label') || ''
      const url = address(el)
      for (const img of el.querySelectorAll('img')) walk(img)
      if (url && label) push({ type: 'link', label: clean(label), url })
      return
    }
    if (tag === 'BUTTON') {
      const label = clean(el.textContent)
      if (label) push({ type: 'button', label })
      return
    }
    // A leaf of text: nothing under it is a block of its own.
    if (!el.querySelector(`${BLOCKS},img,button`)) {
      const said = text(el)
      if (said) push({ type: 'markdown', markdown: said })
      return
    }
    let loose = ''
    const flush = () => {
      const said = loose.split('\n').map(clean).filter(Boolean).join('\n')
      if (said) push({ type: 'markdown', markdown: said })
      loose = ''
    }
    for (const node of el.childNodes) {
      if (node.nodeType === 3) loose += node.textContent
      else if (node.nodeType === 1) {
        flush()
        walk(node)
      }
    }
    flush()
  }
  walk(root)
  return { language: document.documentElement.lang || '', blocks }
}

/** A picture's downloaded file, matched by its address, or by its name when a host serves one picture at many sizes. */
const pictureFileOf = (index) => {
  const keyOf = (url) => {
    try {
      const { host, pathname } = new URL(url)
      return `${host}${pathname.split('/v1/')[0]}`
    } catch {
      return url
    }
  }
  const byKey = new Map()
  for (const [url, found] of Object.entries(index))
    if (found?.file) byKey.set(keyOf(url), found.file)
  return (src) => index[src]?.file ?? byKey.get(keyOf(src)) ?? null
}

/**
 * Writes what each captured page says to `content/pages/<id>.json` (path, title,
 * description, language and its blocks in order, pictures named by their file)
 * and lists them in `content/index.json`. Read from the saved HTML with scripts
 * off, so it can be run again over a capture without visiting the site.
 */
export async function writeContent(out, opts = {}) {
  const read = (name) => {
    try {
      return JSON.parse(readFileSync(join(out, name), 'utf8'))
    } catch {
      return null
    }
  }
  const fileOf = pictureFileOf(read(join('pictures', 'index.json')) ?? {})
  const pages = readdirSync(out)
    .filter((name) => name.endsWith('.html'))
    .map((name) => name.slice(0, -'.html'.length))
    .map((id) => ({ id, meta: read(`${id}.json`) }))
    .filter(({ meta }) => meta?.url)
    .sort((a, b) => a.id.localeCompare(b.id))
  const browser = opts.browser ?? (await launch(out, opts.chromium))
  const dir = join(out, 'content', 'pages')
  mkdirSync(dir, { recursive: true })
  const index = []
  try {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 1440, height: 900 },
    })
    for (const { id, meta } of pages) {
      const page = await context.newPage()
      const html = readFileSync(join(out, `${id}.html`), 'utf8')
      // The saved page stands in for the address it came from; only its styles are fetched, to know what is hidden.
      await page.route('**/*', (route) => {
        const request = route.request()
        if (request.url() === meta.url)
          return route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: html,
          })
        return request.resourceType() === 'stylesheet'
          ? route.continue()
          : route.abort()
      })
      await page
        .goto(meta.url, { waitUntil: 'load', timeout: 30_000 })
        .catch(() => {})
      const found = await page.evaluate(extractContentInPage)
      await page.close()
      const rendered = Array.isArray(meta.text)
        ? meta.text.join(' ')
        : String(meta.text ?? '')
      const saidHere = found.blocks.reduce(
        (sum, b) =>
          sum +
          (b.markdown?.length ??
            b.text?.length ??
            b.items?.join('').length ??
            0),
        0
      )
      if (saidHere < 200 && rendered.length > 1000)
        console.warn(
          `content: ${id} has ${saidHere} characters of text in its saved HTML but ${rendered.length} on the rendered page; the site builds this page with scripts, so its content/ is incomplete`
        )
      const blocks = found.blocks.map((block) =>
        block.type === 'image' ? { ...block, file: fileOf(block.src) } : block
      )
      const path = new URL(meta.url).pathname
      const record = {
        id,
        path,
        url: meta.url,
        title: meta.title ?? '',
        description: meta.description ?? '',
        language: found.language,
        blocks,
      }
      writeFileSync(join(dir, `${id}.json`), JSON.stringify(record, null, 1))
      index.push({
        id,
        path,
        title: record.title,
        file: `content/pages/${id}.json`,
        blocks: blocks.length,
        characters: blocks.reduce(
          (sum, b) =>
            sum +
            (b.markdown?.length ??
              b.text?.length ??
              b.items?.join('').length ??
              0),
          0
        ),
        pictures: blocks.filter((b) => b.type === 'image').length,
        headings: blocks
          .filter((b) => b.type === 'heading')
          .slice(0, 8)
          .map((b) => b.text.slice(0, 80)),
      })
    }
    await context.close()
  } finally {
    if (!opts.browser) {
      await browser.close()
      rmSync(resolve(out, '.browser'), { recursive: true, force: true })
    }
  }
  writeFileSync(
    join(out, 'content', 'index.json'),
    JSON.stringify(index, null, 1)
  )
  writeSeed(out, index)
  writeReferenceManifest(
    out,
    index.map((page) => new URL(page.path, pages[0].meta.url).href)
  )
  return index
}

/**
 * The records `pikku db seed --from <ref>/seed` writes: `site_page.json` and
 * `site_block.json`, built from `content/`. The app declares those two tables
 * (the columns are in the pikku-site-clone skill); the seed folder is data, nothing
 * in it runs. Pictures sit in `seed/pictures/` (hard links to `pictures/`, or copies)
 * because a record's picture has to be inside the folder it is seeded from.
 */
export function writeSeed(out, index) {
  const seed = join(out, 'seed')
  rmSync(seed, { recursive: true, force: true })
  mkdirSync(join(seed, 'pictures'), { recursive: true })
  const placed = new Set()
  const place = (file) => {
    if (!file) return null
    const name = basename(file)
    if (!placed.has(name)) {
      const from = join(out, 'pictures', name)
      if (!existsSync(from)) return null
      try {
        linkSync(from, join(seed, 'pictures', name))
      } catch {
        copyFileSync(from, join(seed, 'pictures', name))
      }
      placed.add(name)
    }
    return `pictures/${name}`
  }
  const pages = []
  const blocks = []
  let documents = 0
  for (const entry of index) {
    const page = JSON.parse(readFileSync(join(out, entry.file), 'utf8'))
    let forms = 0
    try {
      forms = (
        JSON.parse(readFileSync(join(out, `${page.id}.behaviour.json`), 'utf8'))
          .forms ?? []
      ).length
    } catch {}
    const record = {
      slug: page.id,
      path: page.path,
      title: page.title,
      description: page.description,
      language: page.language,
      url: page.url,
      kind: 'page',
    }
    pages.push(record)
    if (isDocument(page.blocks, forms)) {
      // Long running text (terms, privacy, a disclaimer): one Markdown text, not a row per paragraph.
      record.kind = 'document'
      record.markdown = blocksToMarkdown(page.blocks)
      documents++
      continue
    }
    page.blocks.forEach((block, position) => {
      const row = {
        slug: `${page.id}/${position}`,
        page_id: { ref: 'site_page', slug: page.id },
        position,
        type: block.type,
      }
      if (block.type === 'heading')
        Object.assign(row, { level: block.level, text: block.text })
      else if (block.type === 'markdown') row.text = block.markdown
      else if (block.type === 'list')
        Object.assign(row, {
          ordered: block.ordered,
          items: JSON.stringify(block.items),
        })
      else if (block.type === 'link' || block.type === 'button')
        Object.assign(row, { text: block.label, href: block.url })
      else if (block.type === 'image') {
        row.alt = block.alt
        const file = place(block.file)
        if (file) row.image_key = { file, bucket: 'site', visibility: 'public' }
        else row.href = block.src
      }
      blocks.push(row)
    })
  }
  writeFileSync(join(seed, 'site_page.json'), JSON.stringify(pages, null, 1))
  writeFileSync(join(seed, 'site_block.json'), JSON.stringify(blocks, null, 1))
  return {
    pages: pages.length,
    documents,
    blocks: blocks.length,
    pictures: placed.size,
  }
}

/** Long text and nothing else: no picture, no form, paragraphs that average 120 characters or more. */
export function isDocument(blocks, forms = 0) {
  if (forms || blocks.length < 3) return false
  if (
    blocks.some(
      (b) => !['heading', 'markdown', 'list', 'link'].includes(b.type)
    )
  )
    return false
  const paragraphs = blocks.filter((b) => b.type === 'markdown')
  const chars = paragraphs.reduce((sum, b) => sum + b.markdown.length, 0)
  return (
    paragraphs.length > 0 && chars >= 300 && chars / paragraphs.length >= 120
  )
}

export function blocksToMarkdown(blocks) {
  return blocks
    .map((b) => {
      if (b.type === 'heading')
        return `${'#'.repeat(Math.min(Math.max(b.level || 2, 1), 6))} ${b.text}`
      if (b.type === 'list')
        return b.items
          .map((item, i) => (b.ordered ? `${i + 1}. ${item}` : `- ${item}`))
          .join('\n')
      if (b.type === 'link') return `[${b.label}](${b.url})`
      return b.markdown
    })
    .join('\n\n')
}

/**
 * A capture kept as one of the project's references (`artifacts/references/<id>/`)
 * says what it holds in `reference.json`. A later capture of some pages adds to
 * the pages already listed. A capture written anywhere else (the app's own pages,
 * to compare with) is not a reference and gets none.
 */
export function writeReferenceManifest(out, urls, at = new Date()) {
  const dir = resolve(out)
  if (basename(dirname(dir)) !== 'references' || !urls.length) return
  const file = join(dir, 'reference.json')
  let before = {}
  try {
    before = JSON.parse(readFileSync(file, 'utf8'))
  } catch {}
  const addresses = urls.map((u) => new URL(u.split('|')[0]))
  const parts = new Set(Array.isArray(before.parts) ? before.parts : [])
  for (const address of addresses) parts.add(`page:${address.pathname}`)
  writeFileSync(
    file,
    JSON.stringify(
      {
        version: 1,
        id: basename(dir),
        kind: 'website',
        input: before.input ?? { url: `${addresses[0].origin}/` },
        source: { at: at.toISOString() },
        parts: [...parts].sort(),
      },
      null,
      1
    )
  )
}

export async function capture(out, urls, vps, tiles, jobs = 4, opts = {}) {
  mkdirSync(out, { recursive: true })
  // a page given that would change a cart or order on the live site is never opened
  urls = urls.filter((u) => !changesState(u.split('|')[0]))
  const browser = await launch(out, opts.chromium)
  const pool = async (each) => {
    let next = 0
    const worker = async () => {
      while (next < urls.length) {
        const i = next++
        await each(i)
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(jobs, urls.length) }, worker)
    )
  }
  if (opts.behaviour !== false && urls.length) {
    const seen = new Set(),
      recs = new Array(urls.length)
    await pool(async (i) => {
      recs[i] = await captureBehaviour(browser, out, urls[i], seen, opts)
    })
    // a host that lands back on the captured site is another name for it, not another app
    const own = new URL(urls[0].split('|')[0]).host
    const siblings = (await captureSiblings(browser, recs, opts)).filter(
      (s) => new URL(s.url).host !== own
    )
    await summariseBehaviour(out, urls[0].split('|')[0], recs, siblings)
  }
  const index = new Array(urls.length)
  await pool(async (i) => {
    index[i] = await capturePage(browser, out, urls[i], vps, tiles, opts)
  })
  await browser.close()
  // the browser's profile, caches and sockets are not part of the reference: left here they are committed with it
  rmSync(resolve(out, '.browser'), { recursive: true, force: true })
  writeFileSync(join(out, 'capture.json'), JSON.stringify(index, null, 1))
  // what the sitemap listed, so a check can tell a page list that lost pages from one that never had them
  if (sitemapListed.length)
    writeFileSync(join(out, 'sitemap.txt'), `${sitemapListed.join('\n')}\n`)
  else rmSync(join(out, 'sitemap.txt'), { force: true })
  writeReferenceManifest(out, urls)
  const got = opts.pictures === false ? null : await downloadPictures(out, opts)
  // What the pages say, as data to import; a capture stays whole if this one step fails.
  if (opts.content !== false)
    await writeContent(out, opts).catch((error) =>
      console.error(
        `content not written: ${error.message}. Run it again with: site_capture.mjs content ${out}`
      )
    )
  return { pages: index, pictures: got }
}

/** The `<id>.json` page files of a capture (not its layout, style or run files). */
const pageFiles = (out) =>
  readdirSync(out).filter(
    (f) =>
      f.endsWith('.json') &&
      !/(-\d+\.(layout|style)|\.behaviour)\.json$/.test(f) &&
      !['capture.json', 'map.json', 'behaviour.json'].includes(f)
  )

/**
 * Download every picture the capture listed into <out>/pictures/, named after the address and a short hash. Each
 * `<id>.json` gets `file` (relative to <out>) per picture; pictures/index.json maps address -> file and pages.
 * A picture already downloaded is kept. Returns counts.
 */
export async function downloadPictures(
  out,
  { log = console.log, jobs = 6 } = {}
) {
  const dir = join(out, 'pictures')
  mkdirSync(dir, { recursive: true })
  const indexFile = join(dir, 'index.json')
  let index = {}
  try {
    index = JSON.parse(readFileSync(indexFile, 'utf8'))
  } catch {}
  const pagesOf = new Map()
  const docs = []
  for (const f of pageFiles(out)) {
    let doc
    try {
      doc = JSON.parse(readFileSync(join(out, f), 'utf8'))
    } catch {
      continue
    }
    if (!doc || !Array.isArray(doc.pictures)) continue
    docs.push([f, doc])
    for (const p of doc.pictures) {
      const src = typeof p === 'string' ? p : p?.src
      if (src) pagesOf.set(src, [...(pagesOf.get(src) || []), doc.id])
    }
  }
  const nameOf = (src) => {
    const u = new URL(src)
    const hash = createHash('sha1').update(src).digest('hex').slice(0, 8)
    // Wix serves /media/<name>/v1/fill/.../<name>: the media name is the useful one
    const part =
      (u.pathname.match(/\/media\/([^/]+)/) || [])[1] ||
      basename(u.pathname) ||
      'picture'
    const ext = extname(part).toLowerCase()
    return `${part
      .replace(/\.[^.]*$/, '')
      .replace(/[^\w.-]+/g, '-')
      .slice(
        0,
        60
      )}-${hash}${/^\.(jpe?g|png|gif|webp|avif|svg)$/.test(ext) ? ext : ''}`
  }
  const extFor = (type) =>
    ({
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/gif': '.gif',
      'image/webp': '.webp',
      'image/avif': '.avif',
      'image/svg+xml': '.svg',
    })[(type || '').split(';')[0].trim()] || ''
  const todo = [...pagesOf.keys()].filter(
    (src) => !(index[src]?.file && existsSync(join(out, index[src].file)))
  )
  let failed = 0,
    next = 0
  const worker = async () => {
    while (next < todo.length) {
      const src = todo[next++]
      try {
        const r = await fetch(src, { headers: { 'user-agent': UA } })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        let name = nameOf(src)
        if (!extname(name)) name += extFor(r.headers.get('content-type'))
        writeFileSync(join(dir, name), Buffer.from(await r.arrayBuffer()))
        index[src] = { file: `pictures/${name}` }
      } catch (e) {
        failed++
        log(
          `picture not downloaded: ${src.slice(0, 120)} (${String(e.message || e).slice(0, 60)})`
        )
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs, todo.length) }, worker))
  for (const [src, pagesList] of pagesOf)
    if (index[src]) index[src].pages = [...new Set(pagesList)]
  writeFileSync(indexFile, JSON.stringify(index, null, 1))
  for (const [f, doc] of docs) {
    doc.pictures = doc.pictures.map((p) => {
      const src = typeof p === 'string' ? p : p.src
      return { src, file: index[src]?.file ?? null }
    })
    writeFileSync(join(out, f), JSON.stringify(doc, null, 1))
  }
  const downloaded = Object.values(index).filter((v) => v.file).length
  return { listed: pagesOf.size, downloaded, failed, dir }
}

/** Agent-sized copies: about 768 px wide (390 for a phone), cut into tiles about 1024 px tall: each costs roughly 1000 image tokens or less. */
function makeTiles(png, dir, name, w) {
  mkdirSync(dir, { recursive: true })
  const width = w <= 600 ? 390 : 768
  sh('convert', [
    png,
    '-resize',
    `${width}x`,
    '-crop',
    `${width}x1024`,
    '+repage',
    '-quality',
    '80',
    join(dir, `${name}-%d.jpg`),
  ])
}

// ---------------------------------------------------------------- compare (section by section)
const pct = (x) => `${Math.round(x * 100)}%`
const sideOf = (band) => (band.images[0] ? band.images[0].side : 'none')
const bandDesc = (b) =>
  `${b.cols} column${b.cols === 1 ? '' : 's'}${b.images.length ? `, ${b.images.length} picture${b.images.length === 1 ? '' : 's'} (${b.images.map((i) => `${pct(i.w)} wide, ${i.side}`).join('; ')})` : ''}${b.fullBleed ? ', full-width picture' : ''}`
/** Align the reference's sections with yours in order (dynamic programming on how alike two sections are), then list the biggest differences. */
export function sectionDiff(ref, mine) {
  const A = ref.bands,
    B = mine.bands
  const alike = (a, b) =>
    0.5 *
      (a.cols === b.cols
        ? 1
        : Math.min(a.cols, b.cols) / Math.max(a.cols, b.cols)) +
    0.3 *
      (a.images.length === b.images.length
        ? 1
        : Math.min(a.images.length, b.images.length) /
          Math.max(a.images.length, b.images.length, 1)) +
    0.2 * (sideOf(a) === sideOf(b) ? 1 : 0)
  const n = A.length,
    m = B.length
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0)),
    from = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) {
      const d = dp[i - 1][j - 1] + alike(A[i - 1], B[j - 1])
      const u = dp[i - 1][j],
        l = dp[i][j - 1]
      if (d >= u && d >= l) {
        dp[i][j] = d
        from[i][j] = 0
      } else if (u >= l) {
        dp[i][j] = u
        from[i][j] = 1
      } else {
        dp[i][j] = l
        from[i][j] = 2
      }
    }
  const pairs = []
  let i = n,
    j = m
  while (i > 0 && j > 0) {
    if (from[i][j] === 0) {
      pairs.push([i - 1, j - 1])
      i--
      j--
    } else if (from[i][j] === 1) i--
    else j--
  }
  pairs.reverse()
  const matched = new Set(pairs.map((p) => p[0])),
    notes = []
  for (const [ia, ib] of pairs) {
    const a = A[ia],
      b = B[ib],
      sc = alike(a, b)
    if (sc < 0.85)
      notes.push({
        weight: 1 - sc,
        text: `section ${ia + 1} of ${n} (${pct(a.y0)}-${pct(a.y1)} down the page): original has ${bandDesc(a)}; yours (section ${ib + 1}) has ${bandDesc(b)}`,
      })
    const ai = a.images[0],
      bi = b.images[0]
    if (ai && bi && Math.abs(ai.w - bi.w) > 0.12)
      notes.push({
        weight: 0.4,
        text: `section ${ia + 1}: the picture is ${pct(ai.w)} of the page width in the original, ${pct(bi.w)} in yours`,
      })
  }
  for (let k = 0; k < n; k++)
    if (!matched.has(k))
      notes.push({
        weight: 0.9,
        text: `section ${k + 1} of the original (${bandDesc(A[k])}) has no counterpart in your page`,
      })
  if (m > pairs.length)
    notes.push({
      weight: 0.5,
      text: `your page has ${m - pairs.length} section(s) the original does not have`,
    })
  const hr = mine.doc.h / ref.doc.h
  if (hr < 0.85 || hr > 1.15)
    notes.push({
      weight: Math.min(1, Math.abs(1 - hr)),
      text: `page height: original ${ref.doc.h} px, yours ${mine.doc.h} px (${hr.toFixed(2)}x): ${hr > 1 ? 'too much space or a layout that is too narrow/too stacked' : 'content missing or too compact'}`,
    })
  const rm = ref.counts.multiColumnSections,
    mm = mine.counts.multiColumnSections
  if (rm !== mm)
    notes.push({
      weight: 0.7,
      text: `multi-column sections: original ${rm}, yours ${mm}`,
    })
  const score = n ? dp[n][m] / Math.max(n, m) : 1
  return {
    match: +(score * 0.7 + 0.3 * Math.min(hr, 1 / hr)).toFixed(2),
    notes: notes
      .sort((x, y) => y.weight - x.weight)
      .slice(0, 6)
      .map((x) => x.text),
  }
}
function compare(refDir, mineDir, only, width) {
  const files = readdirSync(refDir)
    .filter((x) => /-\d+\.layout\.json$/.test(x))
    .sort()
  for (const f of files) {
    const [, id, vp] = f.match(/^(.*)-(\d+)\.layout\.json$/)
    if ((only && id !== only) || (width && +vp !== +width)) continue
    const mp = join(mineDir, f)
    if (!existsSync(mp)) {
      if (only) console.log(`${id} @${vp}: not captured yet in ${mineDir}`)
      continue
    }
    const d = sectionDiff(
      JSON.parse(readFileSync(join(refDir, f))),
      JSON.parse(readFileSync(mp))
    )
    console.log(
      `${id} @${vp}: match ${d.match}${d.notes.length ? '\n  - ' + d.notes.join('\n  - ') : '  (sections line up)'}`
    )
  }
}

// ---------------------------------------------------------------- check (does the site work as a whole)
async function check(base, refDir) {
  const ids = readdirSync(refDir)
    .filter((x) => /\.layout\.json$/.test(x))
    .map((x) => x.replace(/-\d+\.layout\.json$/, ''))
    .filter((v, i, a) => a.indexOf(v) === i)
  const pageUrl = (id) => {
    try {
      return JSON.parse(readFileSync(join(refDir, `${id}.json`))).url
    } catch {
      return null
    }
  }
  const bad = []
  for (const id of ids) {
    const orig = pageUrl(id)
    const path = orig ? new URL(orig).pathname : id === 'index' ? '/' : `/${id}`
    let status = 0,
      text = '',
      links = []
    try {
      const r = await fetch(base + path, {
        headers: { 'user-agent': UA },
        redirect: 'follow',
      })
      status = r.status
      const html = await r.text()
      text = html
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      links = [...html.matchAll(/<a\b[^>]*href="(\/[^"#?]*)"/g)].map(
        (m) => m[1]
      )
    } catch {}
    const problems = []
    if (status !== 200) problems.push(`status ${status}`)
    if (status === 200 && text.length < 200)
      problems.push(
        `only ${text.length} characters of text in the server-rendered HTML (blank or loaded by script)`
      )
    const broken = []
    for (const l of [...new Set(links)].slice(0, 40)) {
      try {
        const r = await fetch(base + l, { method: 'GET', redirect: 'follow' })
        if (r.status >= 400) broken.push(`${l} (${r.status})`)
      } catch {
        broken.push(l)
      }
    }
    if (broken.length)
      problems.push(`broken links: ${broken.slice(0, 5).join(', ')}`)
    console.log(
      `${id.padEnd(30)} ${path.padEnd(34)} ${problems.length ? 'PROBLEM: ' + problems.join('; ') : 'ok'}`
    )
    if (problems.length) bad.push(id)
  }
  console.log(
    `${ids.length - bad.length} of ${ids.length} pages ok${bad.length ? `; fix: ${bad.join(', ')}` : ''}`
  )
}

// ---------------------------------------------------------------- browser audit: horizontal overflow, broken pictures, script errors
async function auditPage(browser, base, path, widths) {
  const problems = []
  for (const w of widths) {
    const ctx = await browser.newContext({
      viewport: { width: w, height: 900 },
      userAgent: UA,
    })
    const page = await ctx.newPage()
    const bad = new Set(),
      errs = []
    page.on('response', (r) => {
      if (r.request().resourceType() === 'image' && r.status() >= 400)
        bad.add(`${r.status()} ${r.url().slice(0, 100)}`)
    })
    page.on('pageerror', (e) => errs.push(String(e).slice(0, 100)))
    try {
      await page.goto(base + path, { waitUntil: 'load', timeout: 30000 })
      await page.waitForTimeout(500)
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 900) {
          scrollTo(0, y)
          await new Promise((r) => setTimeout(r, 40))
        }
        scrollTo(0, 0)
        await new Promise((r) => setTimeout(r, 300))
      })
      const r = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        broken: [...document.images]
          .filter((i) => i.complete && i.naturalWidth === 0)
          .map((i) => (i.currentSrc || i.src).slice(0, 100)),
      }))
      if (r.sw > w + 4)
        problems.push(`${w}px: horizontal overflow (page is ${r.sw}px wide)`)
      for (const b of r.broken.slice(0, 3))
        problems.push(`${w}px: broken picture ${b}`)
      for (const b of [...bad].slice(0, 3))
        problems.push(`${w}px: picture request failed ${b}`)
      for (const e of errs.slice(0, 2))
        problems.push(`${w}px: script error ${e}`)
    } catch (e) {
      problems.push(`${w}px: did not load (${String(e).slice(0, 60)})`)
    }
    await ctx.close()
  }
  return problems
}
async function audit(base, refDir, only, all) {
  const ids = readdirSync(refDir)
    .filter((x) => /\.layout\.json$/.test(x))
    .map((x) => x.replace(/-\d+\.layout\.json$/, ''))
    .filter((v, i, a) => a.indexOf(v) === i)
  const pathOf = (id) => {
    try {
      return new URL(JSON.parse(readFileSync(join(refDir, `${id}.json`))).url)
        .pathname
    } catch {
      return id === 'index' ? '/' : `/${id}`
    }
  }
  const todo = all ? ids : [only]
  const browser = await launch(resolve('.site-audit'))
  let bad = 0,
    next = 0
  const worker = async () => {
    while (next < todo.length) {
      const id = todo[next++]
      const p = await auditPage(browser, base, pathOf(id), [390, 1440, 1920])
      if (p.length) {
        bad++
        console.log(`${id} (${pathOf(id)})\n  - ${p.join('\n  - ')}`)
      }
    }
  }
  await Promise.all(Array.from({ length: all ? 4 : 1 }, worker))
  await browser.close()
  console.log(
    `${todo.length - bad} of ${todo.length} page(s) clean at 390 / 1440 / 1920 px`
  )
}

// ---------------------------------------------------------------- cli
const [cmd, ...rest] = process.argv.slice(2)
if (
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].split('/').pop())
) {
  if (cmd === 'pages') console.log((await pages(rest[0])).join('\n'))
  else if (cmd === 'pictures')
    console.log(JSON.stringify(await downloadPictures(rest[0])))
  else if (cmd === 'capture') {
    const out = rest.shift()
    let vps = [1440, 390, 1920],
      tiles = false,
      jobs = 4,
      urls = []
    while (rest.length) {
      const a = rest.shift()
      if (a === '--viewports') vps = rest.shift().split(',').map(Number)
      else if (a === '--tiles') tiles = true
      else if (a === '--jobs') jobs = Math.max(1, Number(rest.shift()) || 4)
      else if (a.startsWith('@'))
        urls.push(
          ...readFileSync(a.slice(1), 'utf8').split(/\s+/).filter(Boolean)
        )
      else urls.push(a)
    }
    await capture(out, urls, vps, tiles, jobs)
  } else if (cmd === 'content') {
    const index = await writeContent(rest[0])
    console.log(
      `content: ${index.length} page(s), ${index.reduce((n, p) => n + p.characters, 0)} characters, in ${join(rest[0], 'content')}`
    )
  } else if (cmd === 'compare') {
    let only = null,
      width = null
    const pos = []
    for (let k = 0; k < rest.length; k++) {
      if (rest[k] === '--page') only = rest[++k]
      else if (rest[k] === '--width') width = rest[++k]
      else pos.push(rest[k])
    }
    compare(pos[0], pos[1], only, width)
  } else if (cmd === 'shot') {
    const out = rest[0],
      url = rest[1]
    const w = rest.includes('--width')
      ? Number(rest[rest.indexOf('--width') + 1])
      : 1440
    await capture(out, [url], [w], true, 1, {
      pictures: false,
      behaviour: false,
    })
  } else if (cmd === 'check') {
    const only = rest.includes('--page')
        ? rest[rest.indexOf('--page') + 1]
        : null,
      all = rest.includes('--all')
    if (only || all) await audit(rest[0], rest[1], only, all)
    else await check(rest[0], rest[1])
  } else
    console.log(
      'usage (out-dir/reference-dir: artifacts/references/<site>): pages <root-url> | pictures <out-dir> | capture <out-dir> [--viewports 1440,390,1920] [--tiles] <url|@file>... | shot <out-dir> <url> [--width 1440] | compare <reference-dir> <clone-dir> [--page id] [--width 1440] | check <base-url> <reference-dir> [--page id | --all]'
    )
}
