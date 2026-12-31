import { createFileRoute, notFound } from '@tanstack/react-router'

export const Route = createFileRoute('/missing')({
  loader: () => {
    throw notFound()
  },
  notFoundComponent: () => <p data-testid="missing">that record is gone</p>,
  component: () => <p>unreachable</p>,
})
