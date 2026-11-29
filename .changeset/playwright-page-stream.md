---
'@pikku/playwright': patch
---

New `@pikku/playwright/stream` entry point: `startPageStream(page, { onFrame, quality?, maxWidth?, maxHeight?, everyNthFrame? })` streams a Chromium page as JPEG frames over the CDP screencast and returns `{ input, inspect, resize, stop }`. A frame is acknowledged only after `onFrame` settles. `input` takes pointer events as a fraction of the page (a texture's UV) and key events, and replays them through `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent`. `inspect({ x, y })` returns the element under a point (tag, id, classes, attributes, `data-testid`, a selector that finds it again, and its border box as page fractions) or null. `resize({ width, height })` reflows the page to a panel's size. The module is transport-agnostic and Chromium only.
