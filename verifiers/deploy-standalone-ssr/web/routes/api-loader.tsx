import { createFileRoute } from '@tanstack/react-router'
import { rpc } from '../lib/rpc.gen'

export const Route = createFileRoute('/api-loader')({
  loader: () => rpc().invoke('getGreeting', { name: 'loader' }),
  component: ApiLoader,
})

function ApiLoader() {
  const { message, visitor } = Route.useLoaderData()
  return (
    <main>
      <p data-testid="greeting">{message}</p>
      <p data-testid="api-visitor">api-visitor:{visitor}</p>
    </main>
  )
}
