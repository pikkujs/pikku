import { describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { startPageStream, type PageStreamFrame } from '../src/page-stream.js'

function fakePage() {
  const sent: { method: string; params: any }[] = []
  const handlers: Record<string, (event: any) => unknown> = {}
  const responses: Record<string, (params: any) => unknown> = {}
  const session = {
    on: (name: string, handler: (event: any) => unknown) => {
      handlers[name] = handler
    },
    send: async (method: string, params?: any) => {
      sent.push({ method, params })
      return responses[method]?.(params)
    },
    detach: async () => {},
  }
  const viewports: { width: number; height: number }[] = []
  const page = {
    context: () => ({ newCDPSession: async () => session }),
    viewportSize: () => ({ width: 1000, height: 500 }),
    setViewportSize: async (size: { width: number; height: number }) => {
      viewports.push(size)
    },
  } as unknown as Page
  return { page, sent, handlers, viewports, responses }
}

describe('startPageStream', () => {
  test('starts a jpeg screencast with the given tuning', async () => {
    const { page, sent } = fakePage()
    await startPageStream(page, {
      quality: 50,
      maxWidth: 800,
      onFrame: () => {},
    })
    expect(sent[0]).toEqual({
      method: 'Page.startScreencast',
      params: {
        format: 'jpeg',
        quality: 50,
        maxWidth: 800,
        maxHeight: undefined,
        everyNthFrame: 1,
      },
    })
  })

  test('acks a frame only after the consumer settles', async () => {
    const { page, sent, handlers } = fakePage()
    const frames: PageStreamFrame[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    await startPageStream(page, {
      onFrame: async (frame) => {
        frames.push(frame)
        await gate
      },
    })
    const pending = handlers['Page.screencastFrame']!({
      data: Buffer.from('jpeg').toString('base64'),
      sessionId: 7,
      metadata: { deviceWidth: 640, deviceHeight: 360, timestamp: 12 },
    })
    await Promise.resolve()
    expect(sent.some((s) => s.method === 'Page.screencastFrameAck')).toBe(false)
    release()
    await pending
    expect(frames[0]).toMatchObject({ width: 640, height: 360, timestamp: 12 })
    expect(frames[0]!.data.toString()).toBe('jpeg')
    expect(sent.at(-1)).toEqual({
      method: 'Page.screencastFrameAck',
      params: { sessionId: 7 },
    })
  })

  test('maps fractional pointer input onto the last frame size', async () => {
    const { page, sent, handlers } = fakePage()
    const stream = await startPageStream(page, { onFrame: () => {} })
    await handlers['Page.screencastFrame']!({
      data: '',
      sessionId: 1,
      metadata: { deviceWidth: 800, deviceHeight: 400 },
    })
    await stream.input({ type: 'mouse', action: 'down', x: 0.5, y: 0.25 })
    const call = sent
      .filter((s) => s.method === 'Input.dispatchMouseEvent')
      .at(-1)!
    expect(call.params).toMatchObject({
      type: 'mousePressed',
      x: 400,
      y: 100,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    })
    await stream.input({ type: 'mouse', action: 'up', x: 0.5, y: 0.25 })
    const up = sent
      .filter((s) => s.method === 'Input.dispatchMouseEvent')
      .at(-1)!
    expect(up.params).toMatchObject({ type: 'mouseReleased', buttons: 0 })
  })

  test('resizes the viewport and scales input to the new size', async () => {
    const { page, sent, viewports } = fakePage()
    const stream = await startPageStream(page, { onFrame: () => {} })
    await stream.resize({ width: 400, height: 800 })
    expect(viewports).toEqual([{ width: 400, height: 800 }])
    await stream.input({ type: 'mouse', action: 'move', x: 0.5, y: 0.5 })
    const call = sent
      .filter((s) => s.method === 'Input.dispatchMouseEvent')
      .at(-1)!
    expect(call.params).toMatchObject({ x: 200, y: 400 })
    await stream.stop()
    await stream.resize({ width: 1, height: 1 })
    expect(viewports.length).toBe(1)
  })

  test('describes the element under a point with its rect as page fractions', async () => {
    const { page, sent, responses } = fakePage()
    responses['DOM.getNodeForLocation'] = () => ({ backendNodeId: 5 })
    responses['DOM.describeNode'] = () => ({
      node: {
        localName: 'button',
        attributes: ['id', 'go', 'class', 'btn primary', 'data-testid', 'save'],
      },
    })
    responses['DOM.getBoxModel'] = () => ({
      model: { border: [100, 50, 300, 50, 300, 150, 100, 150] },
    })
    responses['DOM.resolveNode'] = () => ({ object: { objectId: 'o1' } })
    responses['Runtime.callFunctionOn'] = () => ({ result: { value: '#go' } })
    const stream = await startPageStream(page, { onFrame: () => {} })
    const node = await stream.inspect({ x: 0.2, y: 0.2 })
    expect(
      sent.find((s) => s.method === 'DOM.getNodeForLocation')!.params
    ).toEqual({
      x: 200,
      y: 100,
    })
    expect(node).toEqual({
      tag: 'button',
      id: 'go',
      classes: ['btn', 'primary'],
      attributes: { id: 'go', class: 'btn primary', 'data-testid': 'save' },
      testId: 'save',
      selector: '#go',
      rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
    })
    expect(sent.some((s) => s.method === 'Runtime.releaseObject')).toBe(true)
  })

  test('inspect is null when nothing is under the point', async () => {
    const { page, responses } = fakePage()
    responses['DOM.getNodeForLocation'] = () => {
      throw new Error('no node')
    }
    const stream = await startPageStream(page, { onFrame: () => {} })
    expect(await stream.inspect({ x: 0.5, y: 0.5 })).toBeNull()
  })

  test('sends key events and stops sending after stop', async () => {
    const { page, sent } = fakePage()
    const stream = await startPageStream(page, { onFrame: () => {} })
    await stream.input({
      type: 'key',
      action: 'down',
      key: 'a',
      code: 'KeyA',
      text: 'a',
    })
    expect(sent.at(-1)).toEqual({
      method: 'Input.dispatchKeyEvent',
      params: { type: 'keyDown', key: 'a', code: 'KeyA', text: 'a' },
    })
    await stream.stop()
    const count = sent.length
    await stream.input({ type: 'key', action: 'up', key: 'a' })
    expect(sent.length).toBe(count)
    expect(sent.some((s) => s.method === 'Page.stopScreencast')).toBe(true)
  })
})
