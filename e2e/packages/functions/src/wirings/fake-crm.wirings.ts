import { wireAddon } from '#pikku/addon'

// Its MCP endpoint, `/mcp/fake-crm`, offers the reading tools only.
// `createDocument` exists in the addon and is offered nowhere.
wireAddon({
  name: 'fake-crm',
  package: '@pikku/addon-fake-crm',
  auth: true,
  mcp: ['listDocuments', 'getDocument', 'readDocument'],
  mcpEndpoint: true,
})
