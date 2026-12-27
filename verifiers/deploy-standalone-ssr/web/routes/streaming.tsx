import { Await, createFileRoute } from '@tanstack/react-router'
import { Suspense } from 'react'
import { slowReport } from '../lib/server-fns'

export const Route = createFileRoute('/streaming')({
  loader: () => ({ report: slowReport() }),
  component: Streaming,
})

function Streaming() {
  const { report } = Route.useLoaderData()
  return (
    <main>
      <h2 data-testid="shell">streaming shell</h2>
      <Suspense fallback={<p data-testid="fallback">waiting for report</p>}>
        <Await promise={report}>
          {(value) => <p data-testid="report">{value}</p>}
        </Await>
      </Suspense>
    </main>
  )
}
