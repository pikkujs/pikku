/**
 * Stream a Playwright page as JPEG frames and feed pointer and key input back
 * in. Transport-agnostic: the caller decides how frames travel (websocket,
 * data channel) and how input arrives.
 *
 * Chromium only. Frames come from the CDP `Page.startScreencast`, which emits
 * on repaint and has no dirty rectangles; each frame is acknowledged only after
 * `onFrame` settles, so a slow consumer slows the page's frame rate rather than
 * queueing frames.
 */
import type { Page, CDPSession } from '@playwright/test'

export interface PageStreamFrame {
  /** JPEG bytes. */
  data: Buffer
  /** Size of the page's viewport in CSS pixels at capture time. */
  width: number
  height: number
  /** Seconds since the epoch, from the browser. */
  timestamp: number
}

export interface PageStreamOptions {
  /** JPEG quality, 1-100. */
  quality?: number
  /** Frames are scaled down to fit these (px). */
  maxWidth?: number
  maxHeight?: number
  /** Emit every Nth frame the page produces. */
  everyNthFrame?: number
  onFrame: (frame: PageStreamFrame) => void | Promise<void>
}

export type PageStreamInput =
  | {
      type: 'mouse'
      action: 'move' | 'down' | 'up' | 'wheel'
      /** Position as a fraction of the page, 0-1 (a texture's UV, y down). */
      x: number
      y: number
      button?: 'left' | 'middle' | 'right'
      deltaX?: number
      deltaY?: number
    }
  | {
      type: 'key'
      action: 'down' | 'up'
      key: string
      code?: string
      /** The text a key press inserts, when it inserts any. */
      text?: string
    }

export interface PageStreamNode {
  /** Lowercase tag name. */
  tag: string
  id?: string
  classes: string[]
  attributes: Record<string, string>
  /** The element's `data-testid`, when it has one. */
  testId?: string
  /** A selector that finds this element again: id, test id, or a tag path. */
  selector: string
  /** The element's border box as fractions of the page, so a client can draw its own highlight. */
  rect: { x: number; y: number; width: number; height: number }
}

export interface PageStream {
  input(event: PageStreamInput): Promise<void>
  /** The element under a point (fractions of the page, as `input` takes), or null when nothing is there. */
  inspect(point: { x: number; y: number }): Promise<PageStreamNode | null>
  /** Reflow the page to this viewport (CSS px), e.g. a panel's aspect ratio. */
  resize(size: { width: number; height: number }): Promise<void>
  stop(): Promise<void>
}

const selectorOf = `function () {
  const part = (el) => {
    if (el.id) return '#' + CSS.escape(el.id)
    const testId = el.getAttribute('data-testid')
    if (testId) return '[data-testid="' + testId.replace(/"/g, '\\"') + '"]'
    const same = el.parentElement
      ? Array.from(el.parentElement.children).filter((c) => c.localName === el.localName)
      : []
    const tag = el.localName
    return same.length > 1 ? tag + ':nth-of-type(' + (same.indexOf(el) + 1) + ')' : tag
  }
  const parts = []
  for (let el = this; el && el.nodeType === 1; el = el.parentElement) {
    parts.unshift(part(el))
    if (el.id || el.getAttribute('data-testid')) break
  }
  return parts.join(' > ')
}`

interface ScreencastFrameEvent {
  data: string
  sessionId: number
  metadata: { deviceWidth: number; deviceHeight: number; timestamp?: number }
}

export async function startPageStream(
  page: Page,
  options: PageStreamOptions
): Promise<PageStream> {
  const cdp: CDPSession = await page.context().newCDPSession(page)
  let size = page.viewportSize() ?? { width: 1280, height: 720 }
  let stopped = false
  let buttons = 0

  cdp.on('Page.screencastFrame', async (event: ScreencastFrameEvent) => {
    if (stopped) return
    size = {
      width: event.metadata.deviceWidth,
      height: event.metadata.deviceHeight,
    }
    try {
      await options.onFrame({
        data: Buffer.from(event.data, 'base64'),
        width: size.width,
        height: size.height,
        timestamp: event.metadata.timestamp ?? Date.now() / 1000,
      })
    } finally {
      if (!stopped) {
        await cdp
          .send('Page.screencastFrameAck', { sessionId: event.sessionId })
          .catch(() => {})
      }
    }
  })

  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: options.quality ?? 70,
    maxWidth: options.maxWidth,
    maxHeight: options.maxHeight,
    everyNthFrame: options.everyNthFrame ?? 1,
  })

  const buttonBit = { left: 1, right: 2, middle: 4 } as const

  return {
    async input(event) {
      if (stopped) return
      if (event.type === 'key') {
        await cdp.send('Input.dispatchKeyEvent', {
          type: event.action === 'down' ? 'keyDown' : 'keyUp',
          key: event.key,
          code: event.code,
          text: event.action === 'down' ? event.text : undefined,
        })
        return
      }
      const button = event.button ?? 'left'
      if (event.action === 'down') buttons |= buttonBit[button]
      if (event.action === 'up') buttons &= ~buttonBit[button]
      await cdp.send('Input.dispatchMouseEvent', {
        type:
          event.action === 'move'
            ? 'mouseMoved'
            : event.action === 'down'
              ? 'mousePressed'
              : event.action === 'up'
                ? 'mouseReleased'
                : 'mouseWheel',
        x: event.x * size.width,
        y: event.y * size.height,
        button:
          event.action === 'move' || event.action === 'wheel' ? 'none' : button,
        buttons,
        clickCount: event.action === 'down' || event.action === 'up' ? 1 : 0,
        deltaX: event.deltaX ?? 0,
        deltaY: event.deltaY ?? 0,
      })
    },
    async inspect(point) {
      if (stopped) return null
      const location = await cdp
        .send('DOM.getNodeForLocation', {
          x: Math.round(point.x * size.width),
          y: Math.round(point.y * size.height),
        })
        .catch(() => null)
      if (!location) return null
      const { backendNodeId } = location
      const [{ node }, { model }, { object }] = await Promise.all([
        cdp.send('DOM.describeNode', { backendNodeId }),
        cdp.send('DOM.getBoxModel', { backendNodeId }),
        cdp.send('DOM.resolveNode', { backendNodeId }),
      ])
      let selector = node.localName
      if (object.objectId) {
        const result = await cdp.send('Runtime.callFunctionOn', {
          objectId: object.objectId,
          functionDeclaration: selectorOf,
          returnByValue: true,
        })
        selector = result.result.value ?? selector
        await cdp
          .send('Runtime.releaseObject', { objectId: object.objectId })
          .catch(() => {})
      }
      const attributes: Record<string, string> = {}
      const flat: string[] = node.attributes ?? []
      for (let i = 0; i < flat.length; i += 2)
        attributes[flat[i]!] = flat[i + 1]!
      const xs = [0, 2, 4, 6].map((i) => model.border[i]!)
      const ys = [1, 3, 5, 7].map((i) => model.border[i]!)
      const left = Math.min(...xs)
      const top = Math.min(...ys)
      return {
        tag: node.localName,
        id: attributes.id,
        classes: (attributes.class ?? '').split(/\s+/).filter(Boolean),
        attributes,
        testId: attributes['data-testid'],
        selector,
        rect: {
          x: left / size.width,
          y: top / size.height,
          width: (Math.max(...xs) - left) / size.width,
          height: (Math.max(...ys) - top) / size.height,
        },
      }
    },
    async resize(next) {
      if (stopped) return
      await page.setViewportSize(next)
      size = next
    },
    async stop() {
      if (stopped) return
      stopped = true
      await cdp.send('Page.stopScreencast').catch(() => {})
      await cdp.detach().catch(() => {})
    },
  }
}
