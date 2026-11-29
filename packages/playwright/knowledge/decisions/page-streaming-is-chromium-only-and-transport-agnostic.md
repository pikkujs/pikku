---
type: decision
title: Page streaming is Chromium only and leaves the transport to the caller
description: startPageStream drives the CDP screencast and takes input as page fractions, and owns no websocket or WebRTC code
tags: [playwright, stream]
---

# Page streaming is Chromium only and leaves the transport to the caller

`packages/playwright/src/page-stream.ts` takes frames from `Page.startScreencast` through a Playwright CDP session
and replays input with `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent`. CDP exists only in Chromium, so
Firefox and WebKit pages cannot be streamed this way.

Frames are JPEG, sent on repaint with no dirty rectangles. Each is acknowledged after `onFrame` settles, so a slow
consumer lowers the page's frame rate instead of queueing frames.

Pointer input is a fraction of the page (0-1, y down), scaled by the size of the last frame. A caller mapping a
raycast hit on a texture passes the UV straight through.

`inspect` resolves a point with `DOM.getNodeForLocation`, then reads the node, its box model and a selector built in
the page. The rect comes back as page fractions so the client draws the highlight itself instead of waiting on a frame
with one baked in. Elements inside cross-process iframes are not resolved.

`resize` calls `page.setViewportSize`, so the page reflows to the panel's aspect ratio; `maxWidth` and `maxHeight` only
scale the JPEG. A device scale factor is not offered, because Playwright owns the context's device metrics and a second
override from the CDP session would fight it; set `deviceScaleFactor` on the context the page belongs to.

**What this rules out:** a websocket or WebRTC dependency in this package. The caller owns the transport, so a
WebRTC video track can replace JPEG frames without changing the input side.
