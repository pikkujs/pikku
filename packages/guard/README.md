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

- The default is `format: 'text'`. Use it for plain text and source code; literal markup remains literal. Use `'html'` for HTML (also applies to string values inside JSON). The filter parses HTML without running scripts or fetching resources. It removes comments, `hidden`, `aria-hidden="true"`, hidden inputs, templates, and common inline styles (`display:none`, `visibility:hidden`/`collapse`, `content-visibility:hidden`, `opacity:0`). It does not evaluate stylesheets, the CSS cascade, layout, or JavaScript. Retained HTML is still source, including scripts and attributes.
- Bidirectional controls, common invisible characters, and Unicode tags are removed, including their HTML character references in text and attributes. Unicode tag removals carry a decoded ASCII rendering. The filter keeps recognized emoji tag flags, emoji ZWJ sequences, joiners used in non-Latin writing, and zero-width spaces for common scripts that use them for word or line breaks. It does not perform Unicode normalization or detect lookalikes. Stripping bidi controls can change how mixed-direction text is displayed.
- JSON input means a JSON value, not JSON source text. Strings and keys are filtered without changing numbers, booleans, or null. If two keys scrub to the same spelling, the first wins and the other entry is dropped. Use plain data, not class instances or cycles.
- A removal records the original path (keys and array indices, with `[]` for the root), `target: 'value' | 'key'`, and, for strings, a half-open UTF-16 range. Removed subtrees are reported as a whole; their descendants are not inspected separately. Treat paths and `decoded` as untrusted too.
- `maxLength` defaults to 256,000 UTF-16 code units. Text is cut at a grapheme boundary; oversized serialized JSON is replaced with `null`. JSON containers at depth 64 are replaced with `null`. These limits report removals. Cap fetched bytes and use request limits separately: the output limit is not a limit on the cost of parsing the input.

## Review with an existing Pikku runner

```ts
import { review } from '@pikku/guard'

const result = await review(pageHtml, {
  model: 'reviewer', // a model configured for the app's agentRunner
  scrub: { format: 'html' },
})
```

Review always scrubs first, sends only that content as JSON-marked untrusted data, and uses the Pikku `AgentRunnerService` with no tools or conversation history. It defaults to the bootstrapped app's singleton runner; pass `runner` explicitly for standalone use. Retained script code is reviewed just like visible text. JSON values are reviewed as compact serialized JSON. Calls cover the entire scrubbed input in overlapping chunks (default 4,000 UTF-16 code units, up to 256 units of overlap). `chunkSize`, `overlap`, and `timeoutMs` are configurable; the default 30-second deadline covers all model calls combined.

A reviewed result has verdict `safe`, `suspicious`, or `unsafe` (the worst chunk verdict), with findings for flagged passages. The categories are `instruction-override`, `role-impersonation`, `data-exfiltration`, `tool-manipulation`, `reviewer-manipulation`, and `other` (`none` for a safe chunk). Findings carry half-open UTF-16 offsets into the **scrubbed** text or compact JSON and a passage sliced by code. No model-written explanation or quote is returned. A timeout, reply that fails validation, refusal, provider error, or truncated scrub input returns `status: 'not-reviewed'`, never `safe`. Chunking does not give the reviewer full-document context, and a schema-valid wrong answer is still possible. Only send content you are allowed to share with your model provider.

## Agent middleware

```ts
import { guardAgentMiddleware } from '@pikku/guard'

// Include in pikkuAgent({ ..., agentMiddleware: [guard] }).
const guard = guardAgentMiddleware({
  scrub: { format: 'html' },
  filterTool: (name) => name === 'fetchPage',
  filterMessage: (message) => message.role === 'tool',
  review: { model: 'reviewer' },
})
```

The middleware runs `modifyInput` on selected messages (user and tool messages by default) and `afterToolCall` on selected tool results (all tools by default). It handles message text, named data and recorded tool results. It does not inspect images/files, instructions, tool arguments, or outputs from other middleware that runs later. Choose the format and selectors to match your inputs. Previously recorded string results are treated as strings, not parsed as JSON. Review uses the singleton `agentRunner`; omit `review` to scrub only. With review enabled, suspicious, unsafe and not-reviewed content is replaced with a fixed placeholder. Without review, valid cleaned content is passed through; an input that cannot be scrubbed is withheld.
