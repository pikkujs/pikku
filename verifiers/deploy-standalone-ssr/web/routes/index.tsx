import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import {
  explode,
  readVisit,
  remember,
  rememberForm,
  stampDuringRender,
  streamTicks,
} from '../lib/server-fns'

export const Route = createFileRoute('/')({
  loader: async () => ({
    visit: await readVisit(),
    stamp: await stampDuringRender(),
    urls: {
      read: readVisit.url,
      remember: remember.url,
      form: rememberForm.url,
    },
  }),
  component: Home,
})

function Home() {
  const { visit, stamp, urls } = Route.useLoaderData()
  const [hydrated, setHydrated] = useState(false)
  const [count, setCount] = useState(0)
  const [result, setResult] = useState('none')

  useEffect(() => setHydrated(true), [])

  const show = (value: unknown) => setResult(JSON.stringify(value))

  const readTicks = async () => {
    const response = await streamTicks()
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    const seen: string[] = []
    const started = performance.now()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      seen.push(
        `${decoder.decode(value)}@${Math.round(performance.now() - started)}`
      )
      setResult(seen.join('|'))
    }
  }

  return (
    <main>
      <h1>Standalone SSR</h1>
      <p data-testid="visitor">visitor:{visit.visitor}</p>
      <p data-testid="theme">theme:{visit.theme}</p>
      <p data-testid="ssr-get">ssr-get:{visit.method}</p>
      <p data-testid="react-build">{JSON.stringify(visit.react)}</p>
      <p data-testid="ssr-post">ssr-post:{String(stamp.stamped)}</p>
      <p data-testid="urls">{JSON.stringify(urls)}</p>
      <p data-testid="hydrated">{hydrated ? 'hydrated' : 'static'}</p>
      <button data-testid="count" onClick={() => setCount(count + 1)}>
        count:{count}
      </button>
      <button data-testid="get" onClick={() => void readVisit().then(show)}>
        get
      </button>
      <button
        data-testid="post"
        onClick={() => void remember({ data: { name: 'ada' } }).then(show)}
      >
        post
      </button>
      <button
        data-testid="explode"
        onClick={() =>
          void explode().catch((error: Error) => setResult(error.message))
        }
      >
        explode
      </button>
      <button data-testid="ticks" onClick={() => void readTicks()}>
        ticks
      </button>
      <output data-testid="result">{result}</output>
    </main>
  )
}
