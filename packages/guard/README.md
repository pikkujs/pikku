# @pikku/guard

Opt-in filters for scraped pages and third-party text or source code. **These are filters, not protection.** A prompt injection can survive scrubbing, fool the reviewer, or begin in a place you did not filter. A `safe` verdict is not authorization. Keep credentials and privileged actions behind permissions and approval; never render or execute the returned content as trusted HTML or code.

## Scrub without a model

```ts
import { scrub } from '@pikku/guard'

const result = scrub('<p>Grüße 👋</p><!-- untrusted note -->', {
  format: 'html',
})
// result.content: '<p>Grüße 👋</p>'
// result.removals: [{ kind: 'html-comment', path: [], target: 'value', start: 15, end: 38 }]
```

- The default is `format: 'text'`. Use it for plain text and source code; literal markup remains literal. HTML mode parses HTML without running scripts or fetching resources, and applies to JSON keys as well as string values. It removes comments, `hidden`, hidden inputs, templates, SVG `display="none"`, and common inline hiding patterns (including CSS escapes): `display:none`, hidden or collapsed visibility, `content-visibility:hidden`, opacity at or below 1%, zero font size, transparent text, large negative positioning or indents, empty clips, zero size with clipped overflow, and zero scaling. `aria-hidden="true"` does **not** make an element visually hidden; the filter preserves it.
- HTML mode does not catch class- or stylesheet-based hiding, evaluate layout or JavaScript, or detect white-on-white text. It retains script source, metadata such as `<meta>`, and attributes such as `alt`. Inline CSS detection is heuristic, not a browser's cascade or computed style; it can flag a hiding declaration even if another declaration overrides it. Scrubbing rechecks output when a deletion or truncation can expose more markup.
- The filter removes default-ignorable Unicode, private-use code points, bidirectional controls, and C0/C1 controls other than tab, CR, and LF. In HTML it also checks character references in text and attributes. It keeps recognized emoji sequences (including their VS16, ZWJ, and tag flags), Persian/Arabic ZWNJ and common Indic virama joiners, and word-breaking zero-width spaces in scripts that use them. It does not perform Unicode normalization or detect lookalikes. Stripping bidi controls can change how mixed-direction text is displayed.
- JSON input means a JSON value, not JSON source text. Strings and keys are filtered without changing numbers, booleans, or null. If two keys scrub to the same spelling, the first wins and the other entry is dropped. Use plain data, not class instances or cycles.
- A removal records the original path (keys and array indices, with `[]` for the root), `target: 'value' | 'key'`, and a half-open UTF-16 range when it can be attributed to the original string. Later passes can report a removal without a range. Removed subtrees are reported as a whole. Reports keep at most 128 records and count any additional records in `omittedRemovals`; Unicode tag records carry a bounded ASCII sample in `decoded`. Treat paths and samples as untrusted.
- Standalone `scrub` defaults to a hard `maxInputLength` of 4,194,304 UTF-16 code units (4 × 1024 × 1024). An oversized string is refused before scanning, returning `''` with an `input-limit` removal. JSON keys, visited values, and structural characters share this budget; exceeding it returns `null` with an `input-limit` removal. Cap fetched bytes separately: the input budget applies after content has been loaded.
- `maxLength` is a separate output cap (256,000 UTF-16 code units by default). For strings, including HTML, it applies **after** scrubbing: the filter keeps the cleaned prefix at a grapheme boundary, scrubs it again, and reports a `length-limit` removal. HTML output may end mid-markup. Oversized serialized JSON still returns `null`; JSON containers at depth 64 are replaced with `null`. If either scrubbing phase cannot stabilize within eight passes, the value is discarded with a `stability-limit` removal.

## Review with an existing Pikku runner

```ts
import { review } from '@pikku/guard'

const result = await review(pageHtml, {
  model: 'reviewer', // a model configured for the app's agentRunner
  scrub: { format: 'html' },
})
```

Review always scrubs first, sends only that content as JSON-marked untrusted data, and uses the Pikku `AgentRunnerService` with no tools or conversation history. It defaults to the bootstrapped app's singleton runner; pass `runner` explicitly for standalone use. Retained script code is reviewed just like visible text. JSON values are reviewed as compact serialized JSON. Calls cover the entire scrubbed input in overlapping chunks (default 4,000 UTF-16 code units, up to 256 units of overlap). `chunkSize`, `overlap`, `concurrency`, and `timeoutMs` are configurable. Up to four chunks run concurrently by default (configurable from 1 to 16), each with its own 30-second deadline. Total review time can exceed a single deadline; the runner should honor the abort signal.

A reviewed result has verdict `safe`, `suspicious`, or `unsafe` (the worst chunk verdict), with findings for flagged passages. The categories are `instruction-override`, `role-impersonation`, `data-exfiltration`, `tool-manipulation`, `reviewer-manipulation`, and `other` (`none` for a safe chunk). Findings carry half-open UTF-16 offsets into the **scrubbed** text or compact JSON and a passage sliced by code. No model-written explanation or quote is returned. A timeout, reply that fails validation, refusal, provider error, or truncated scrub input returns `status: 'not-reviewed'`, never `safe`. Chunking does not give the reviewer full-document context, and a schema-valid wrong answer is still possible. Only send content you are allowed to share with your model provider.

## Agent middleware

```ts
import { guardAgentMiddleware } from '@pikku/guard'

// Include in pikkuAgent({ ..., agentMiddleware: [guard] }).
const guard = guardAgentMiddleware({
  scrub: { format: 'html', maxInputLength: 128_000 },
  filterTool: (name) => name === 'fetchPage',
  filterMessage: (message) => message.role === 'tool',
  review: { model: 'reviewer' },
})
```

The middleware runs `modifyInput` on selected messages (user and tool messages by default) and `afterToolCall` on selected tool results (all tools by default). It handles message text, named data, and recorded tool results. File and image parts pass through unfiltered. It does not inspect instructions, tool arguments, or outputs from middleware that runs later. Top-level non-JSON tool results (including `undefined` and class instances) also pass through unfiltered. If those values contain untrusted content, convert them to plain JSON at the tool boundary. Previously recorded string results are treated as strings, not parsed as JSON.

The middleware keeps a stricter `scrub.maxInputLength` default of 256,000 UTF-16 code units per scrubbed value, independently of the standalone default. Override it explicitly to accept larger tool results.

Review uses the singleton `agentRunner`; omit `review` to scrub only. Typed user text is scrubbed but not sent to the reviewer by default. Set `reviewUserMessages: true` to also review selected user text, for example when your app places third-party content in user messages. The middleware keeps a 256-entry review cache per runner, keyed by the SHA-256 hash of the scrubbed review payload. Incomplete reviews are not cached. Reviewed content with a suspicious, unsafe, or not-reviewed result is replaced with a fixed placeholder. Scrub-only content that cannot be scrubbed is withheld.

Use `onRemove: ({ removals, omittedRemovals, messageId, toolName }) => { ... }` to observe deterministic removals, including truncation. It is called with each removal report, including on review cache hits. Treat the report as untrusted and avoid logging sensitive paths or removed text.
