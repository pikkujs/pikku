import * as React from 'react'
import { createServerFn } from '@tanstack/react-start'
import { getCookie, getRequest, setCookie } from '@tanstack/react-start/server'
import { probeReact } from './react-probe'

const SLOW_MS = 1500

export const readVisit = createServerFn({ method: 'GET' }).handler(
  async () => ({
    visitor: getCookie('visitor') ?? 'anonymous',
    theme: getCookie('theme') ?? 'none',
    method: getRequest().method,
    react: probeReact(React),
  })
)

export const remember = createServerFn({ method: 'POST' })
  .validator((data: { name: string }) => data)
  .handler(async ({ data }) => {
    setCookie('visitor', data.name, { path: '/' })
    setCookie('seen', 'yes', { path: '/', httpOnly: true })
    return { stored: data.name, method: getRequest().method }
  })

export const rememberForm = createServerFn({ method: 'POST' })
  .validator((data: FormData) => ({ name: data.get('name') as string }))
  .handler(async ({ data }) => {
    setCookie('visitor', data.name, { path: '/' })
    return new Response(`form stored ${data.name}`)
  })

export const stampDuringRender = createServerFn({ method: 'POST' }).handler(
  async () => {
    setCookie('rendered', 'on-server', { path: '/' })
    setCookie('rendered-too', 'also-on-server', { path: '/' })
    return { stamped: true }
  }
)

export const slowReport = createServerFn({ method: 'GET' }).handler(
  async () => {
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
    return ['delayed', 'content', 'arrived'].join('-')
  }
)

/** Past the latest moment Bun's 10s default cuts a quiet connection, about 12s. */
export const lateReport = createServerFn({ method: 'GET' }).handler(
  async () => {
    await new Promise((resolve) => setTimeout(resolve, 13_000))
    return ['late', 'content', 'arrived'].join('-')
  }
)

export const streamTicks = createServerFn({ method: 'GET' }).handler(
  async () => {
    const encoder = new TextEncoder()
    return new Response(
      new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode('tick-one;'))
          await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
          controller.enqueue(encoder.encode('tick-two;'))
          controller.close()
        },
      }),
      { headers: { 'content-type': 'text/plain' } }
    )
  }
)

export const lazyOnServer = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { describeLazily } = await import('./lazy-server')
    return describeLazily()
  }
)

export const explode = createServerFn({ method: 'POST' }).handler(async () => {
  throw new Error('the server function refused')
})
