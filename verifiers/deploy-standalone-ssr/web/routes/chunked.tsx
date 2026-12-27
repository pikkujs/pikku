import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { lazyOnServer } from '../lib/server-fns'

export const Route = createFileRoute('/chunked')({
  loader: () => lazyOnServer(),
  component: Chunked,
})

function Chunked() {
  const fromServer = Route.useLoaderData()
  const [fromClient, setFromClient] = useState('not imported')
  return (
    <main>
      <p data-testid="lazy-server">{fromServer}</p>
      <button
        data-testid="import"
        onClick={() =>
          void import('../lib/lazy-client').then((lazy) =>
            setFromClient(lazy.describeInBrowser())
          )
        }
      >
        import
      </button>
      <p data-testid="lazy-client">{fromClient}</p>
    </main>
  )
}
