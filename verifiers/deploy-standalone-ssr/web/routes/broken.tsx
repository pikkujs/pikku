import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/broken')({
  loader: (): never => {
    throw new Error('the loader broke')
  },
  errorComponent: () => <p data-testid="broken">something broke</p>,
})
