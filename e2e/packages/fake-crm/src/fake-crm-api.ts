import { addError, PikkuError } from '@pikku/core/errors'

const API_URL = 'http://localhost:4098'

export class FakeCrmNotConnectedError extends PikkuError {}
addError(FakeCrmNotConnectedError, {
  status: 403,
  mcpCode: -32001,
  message: 'Connect your Fake CRM account first.',
})

export class FakeCrmDocumentNotFoundError extends PikkuError {}
addError(FakeCrmDocumentNotFoundError, {
  status: 404,
  mcpCode: -32002,
  message: 'No such document in your Fake CRM account.',
})

export const fakeCrmRequest = async <T>(
  credential: { accessToken: string } | null | undefined,
  path: string,
  init?: { method: string; body: string }
): Promise<T> => {
  if (!credential) {
    throw new FakeCrmNotConnectedError()
  }
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${credential.accessToken}`,
      'content-type': 'application/json',
    },
  })
  if (response.status === 404) {
    throw new FakeCrmDocumentNotFoundError()
  }
  if (!response.ok) {
    throw new Error(`Fake CRM answered ${response.status} for ${path}`)
  }
  return (await response.json()) as T
}
