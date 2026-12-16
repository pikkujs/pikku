// Bundled in the disposable project so the browser uses its generated clients.
import React from 'react'
import { createRoot } from 'react-dom/client'
import {
  asI18n,
  asI18nStub,
  brandMessages,
  completeMessages,
  createAnalytics,
  createAppI18n,
  createFeatureFlags,
  createLocaleStore,
  createMessages,
  createPikku,
  fitWithin,
  mergeMessages,
  PikkuProvider,
  prepareImage,
  sep,
  useFeatureFlag,
  usePhotoCapture,
  usePikkuAgent,
  usePikkuAnalytics,
  usePikkuFeatureFlags,
  usePikkuFetch,
  usePikkuRealtime,
  usePikkuRPC,
  usePikkuWorkflow,
} from '@pikku/react'
import { PikkuFetch } from './.pikku/sdk/api/exposed/pikku-fetch.gen.ts'
import { PikkuRPC } from './.pikku/sdk/api/exposed/pikku-rpc.gen.ts'
import { PikkuRealtime } from './.pikku/sdk/api/exposed/pikku-realtime.gen.ts'

const pikku = {
  ...createPikku(PikkuFetch, PikkuRPC, PikkuRealtime, {
    serverUrl: location.origin,
  }),
  analytics: createAnalytics({ endpoint: '/analytics' }),
  featureFlags: createFeatureFlags({ endpoint: '/feature-flags' }),
}

const locales = ['en', 'de']
const store = createLocaleStore({ locales, defaultLocale: 'en' })
store.setActiveLocale('de')
const base = completeMessages({ status: () => asI18n('Ready') })
const messages = mergeMessages(base, { status: () => asI18nStub('Bereit') })
const i18n = createAppI18n({
  runtime: { locales, baseLocale: 'en', overwriteGetLocale() {} },
  active: { defaultLocale: 'en' },
  messages: brandMessages(messages),
})
const { MessagesProvider, useM } = createMessages(base)

function Probe() {
  const agent = usePikkuAgent('projectHelper')
  const workflow = usePikkuWorkflow('recordVisit')
  const rpc = usePikkuRPC()
  const http = usePikkuFetch()
  const realtime = usePikkuRealtime()
  const analytics = usePikkuAnalytics()
  const flags = usePikkuFeatureFlags()
  const invoice = useFeatureFlag('newInvoiceLayout')
  const capture = usePhotoCapture({ maxEdge: 8 })
  const m = useM()
  window.probe = {
    captured: capture.photo?.width,
    captureError: capture.error?.message,
    ready: flags.ready,
    invoice,
    async run(marker) {
      const expected = fitWithin(32, 16, 8)
      const canvas = document.createElement('canvas')
      canvas.width = 32
      canvas.height = 16
      const blob = await new Promise((resolve) => canvas.toBlob(resolve))
      const file = new File([blob], 'probe.png', { type: 'image/png' })
      const prepared = await prepareImage(file, { maxEdge: 8 })
      const echo = new Promise((resolve, reject) => {
        const stream = realtime.subscribeToSSE(
          '/otlp/runs/stream',
          (batch) => {
            const event = batch.events.find(
              (e) => e.functionId === 'probeEcho' && e.phase === 'end'
            )
            if (event) {
              stream.close()
              resolve(event.traceId)
            }
          },
          reject
        )
      })
      const directory = await http.get('/probe/directory/roles')
      const reply = await rpc.invoke('probeEcho', { marker })
      const turn = await agent.run({
        message: 'List projects',
        resourceId: 'studio',
        threadId: crypto.randomUUID(),
      })
      await workflow.run({ marker })
      analytics.event('page_viewed', { path: '/probe/react/' + marker })
      analytics.flush()
      const trace = await Promise.race([
        echo,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Missing browser SSE echo')), 6500)
        ),
      ])
      realtime.close()
      analytics.stop()
      return {
        label: store.getLocale() + sep(' · ') + m.status(),
        translated: i18n.m.status(),
        defaultLabel: base.status(),
        expected,
        width: prepared.width,
        height: prepared.height,
        file: canvas.toDataURL(),
        marker: reply.marker,
        trace,
        roles: directory.roles,
        result: turn.result,
        flag: flags.all().newInvoiceLayout,
      }
    },
  }
  return <button onClick={() => capture.open()}>Choose test photo</button>
}

createRoot(document.getElementById('root')).render(
  React.createElement(
    PikkuProvider,
    { pikku },
    <MessagesProvider messages={messages}>
      <Probe />
    </MessagesProvider>
  )
)
