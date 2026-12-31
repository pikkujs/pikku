import { z } from 'zod'
import { pikkuSessionlessFunc } from '#pikku/addon/function'
import { fakeCrmRequest } from '../fake-crm-api.js'

const Document = z.object({ id: z.string(), name: z.string() })
export const DocumentIdInput = z.object({ id: z.string() })
export const CreateDocumentInput = z.object({ name: z.string() })
export const CreateDocumentOutput = z.object({
  id: z.string(),
  name: z.string(),
})

export const ListDocumentsOutput = z.object({ documents: z.array(Document) })
export const GetDocumentOutput = z.object({
  id: z.string(),
  name: z.string(),
  owner: z.string(),
})
export const ReadDocumentOutput = z.object({ id: z.string(), text: z.string() })

export const listDocuments = pikkuSessionlessFunc({
  description: "Lists the documents in the signed-in user's Fake CRM account",
  output: ListDocumentsOutput,
  func: async (_services, _data, { getCredential }) =>
    fakeCrmRequest<z.infer<typeof ListDocumentsOutput>>(
      await getCredential?.<{ accessToken: string }>('fake-crm-user'),
      '/documents'
    ),
})

export const getDocument = pikkuSessionlessFunc({
  description: 'Reads the details of one Fake CRM document',
  input: DocumentIdInput,
  output: GetDocumentOutput,
  func: async (_services, { id }, { getCredential }) =>
    fakeCrmRequest<z.infer<typeof GetDocumentOutput>>(
      await getCredential?.<{ accessToken: string }>('fake-crm-user'),
      `/documents/${encodeURIComponent(id)}`
    ),
})

export const readDocument = pikkuSessionlessFunc({
  description: 'Reads the text of one Fake CRM document',
  input: DocumentIdInput,
  output: ReadDocumentOutput,
  func: async (_services, { id }, { getCredential }) =>
    fakeCrmRequest<z.infer<typeof ReadDocumentOutput>>(
      await getCredential?.<{ accessToken: string }>('fake-crm-user'),
      `/documents/${encodeURIComponent(id)}/content`
    ),
})

export const createDocument = pikkuSessionlessFunc({
  description: "Creates a document in the signed-in user's Fake CRM account",
  input: CreateDocumentInput,
  output: CreateDocumentOutput,
  func: async (_services, { name }, { getCredential }) =>
    fakeCrmRequest<z.infer<typeof CreateDocumentOutput>>(
      await getCredential?.<{ accessToken: string }>('fake-crm-user'),
      '/documents',
      { method: 'POST', body: JSON.stringify({ name }) }
    ),
})
