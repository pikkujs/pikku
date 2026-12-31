import { Await, createFileRoute } from '@tanstack/react-router'
import { Suspense } from 'react'
import { lateReport } from '../lib/server-fns'

export const Route = createFileRoute('/patient')({
  loader: () => ({ report: lateReport() }),
  component: Patient,
})

function Patient() {
  const { report } = Route.useLoaderData()
  return (
    <main>
      <Suspense fallback={<p>still waiting</p>}>
        <Await promise={report}>{(value) => <p>{value}</p>}</Await>
      </Suspense>
    </main>
  )
}
