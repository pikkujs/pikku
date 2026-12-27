/**
 * One reviewed description per service that accepts a plain key. A connector
 * builds a request without the key. The key is only added once that request
 * matches what is written here.
 */
export type Profile = {
  packageName: string
  title: string
  /** The name the connector asks for. It only ever receives a placeholder. */
  credential: string
  /** `*` stands for the one part of the name that belongs to the customer. */
  origin: string
  /** Hands the customer's own host to the connector. */
  configure?: (host: string) => {
    variables?: Readonly<Record<string, string>>
    publicFields?: Readonly<Record<string, string>>
  }
  /** Where the key goes. Follows the service, not what the connector does. */
  authenticate: (key: string) => readonly [header: string, value: string]
  headers?: Readonly<Record<string, string>>
  /** Input every action needs that is the same for everyone. */
  input?: Readonly<Record<string, string>>
  /** One read that shows whether the service accepts a key. */
  check?: { action: string; input: Readonly<Record<string, unknown>> }
  /**
   * The one request each action may make. `*` stands for an id and `{name}` for
   * a name people chose, each one part of the path, so an id such as
   * `../orders` cannot turn an action into another one. What follows the `?`
   * are the only query parameters it may use, and a write has none. An action
   * that is missing here cannot be called.
   */
  reads: Readonly<Record<string, string>>
  writes: Readonly<Record<string, string>>
}

const bearer = (key: string) => ['authorization', 'Bearer ' + key] as const
const notionVersion = '2026-03-11'

export const profiles: readonly Profile[] = [
  {
    packageName: '@pikku/addon-airtable',
    title: 'Airtable',
    credential: 'AIRTABLE_API_KEY',
    origin: 'https://api.airtable.com',
    authenticate: bearer,
    // Without a base to look in, no action can test a key.
    reads: {
      listRecords: 'GET /v0/app*/{name}?pageSize&offset&filterByFormula&sort',
      getRecord: 'GET /v0/app*/{name}/rec*',
    },
    writes: {
      createRecord: 'POST /v0/app*/{name}',
      updateRecord: 'PATCH /v0/app*/{name}/rec*',
      deleteRecord: 'DELETE /v0/app*/{name}/rec*',
    },
  },
  {
    packageName: '@pikku/addon-freshdesk',
    title: 'Freshdesk',
    credential: 'freshdesk',
    origin: 'https://*.freshdesk.com',
    configure: (host) => ({
      variables: { FRESHDESK_BASE_URL: 'https://' + host + '/api/v2' },
    }),
    // Freshdesk takes the key as the user name and ignores the password.
    authenticate: (key) => [
      'authorization',
      'Basic ' + Buffer.from(key + ':X').toString('base64'),
    ],
    check: { action: 'ticketGetAll', input: {} },
    reads: {
      contactGet: 'GET /api/v2/contacts/*',
      contactGetAll: 'GET /api/v2/contacts',
      ticketGet: 'GET /api/v2/tickets/*',
      ticketGetAll: 'GET /api/v2/tickets',
    },
    writes: {
      contactCreate: 'POST /api/v2/contacts',
      contactDelete: 'DELETE /api/v2/contacts/*',
      contactUpdate: 'PUT /api/v2/contacts/*',
      ticketCreate: 'POST /api/v2/tickets',
      ticketDelete: 'DELETE /api/v2/tickets/*',
      ticketUpdate: 'PUT /api/v2/tickets/*',
    },
  },
  {
    // Forms are left out: they are submitted to a different address.
    packageName: '@pikku/addon-hubspot',
    title: 'HubSpot',
    credential: 'HUBSPOT_API_KEY',
    origin: 'https://api.hubapi.com',
    authenticate: bearer,
    check: { action: 'contactList', input: { limit: 1 } },
    reads: {
      companyGet: 'GET /crm/v3/objects/companies/*?properties',
      companyList: 'GET /crm/v3/objects/companies?limit&after&properties',
      companySearchByDomain: 'POST /crm/v3/objects/companies/search',
      contactGet: 'GET /crm/v3/objects/contacts/*?properties',
      contactList: 'GET /crm/v3/objects/contacts?limit&after&properties',
      contactSearch: 'POST /crm/v3/objects/contacts/search',
      dealGet: 'GET /crm/v3/objects/deals/*?properties',
      dealList: 'GET /crm/v3/objects/deals?limit&after&properties',
      dealSearch: 'POST /crm/v3/objects/deals/search',
      engagementGet: 'GET /engagements/v1/engagements/*',
      engagementList: 'GET /engagements/v1/engagements/paged?limit&offset',
      formGetFields: 'GET /marketing/v3/forms/*',
      ticketGet: 'GET /crm/v3/objects/tickets/*?properties',
      ticketList: 'GET /crm/v3/objects/tickets?limit&after&properties',
    },
    writes: {
      companyCreate: 'POST /crm/v3/objects/companies',
      companyDelete: 'DELETE /crm/v3/objects/companies/*',
      companyUpdate: 'PATCH /crm/v3/objects/companies/*',
      contactDelete: 'DELETE /crm/v3/objects/contacts/*',
      contactListAdd: 'POST /contacts/v1/lists/*/add',
      contactListRemove: 'POST /contacts/v1/lists/*/remove',
      contactUpsert: 'POST /crm/v3/objects/contacts',
      dealCreate: 'POST /crm/v3/objects/deals',
      dealDelete: 'DELETE /crm/v3/objects/deals/*',
      dealUpdate: 'PATCH /crm/v3/objects/deals/*',
      engagementCreate: 'POST /engagements/v1/engagements',
      engagementDelete: 'DELETE /engagements/v1/engagements/*',
      ticketCreate: 'POST /crm/v3/objects/tickets',
      ticketDelete: 'DELETE /crm/v3/objects/tickets/*',
      ticketUpdate: 'PATCH /crm/v3/objects/tickets/*',
    },
  },
  {
    // Left out: token management, uploads, and the actions whose published
    // input drops what the caller sends, such as postPage.
    packageName: '@pikku/addon-notion',
    title: 'Notion',
    credential: 'notion',
    origin: 'https://api.notion.com',
    authenticate: bearer,
    headers: { 'notion-version': notionVersion },
    input: { 'Notion-Version': notionVersion },
    check: { action: 'getSelf', input: {} },
    reads: {
      getBlockChildren: 'GET /v1/blocks/*/children?start_cursor&page_size',
      getSelf: 'GET /v1/users/me',
      getUser: 'GET /v1/users/*',
      getUsers: 'GET /v1/users?start_cursor&page_size',
      listComments: 'GET /v1/comments?block_id&start_cursor&page_size',
      postSearch: 'POST /v1/search',
      retrieveABlock: 'GET /v1/blocks/*',
      retrieveADataSource: 'GET /v1/data_sources/*',
      retrieveAPage: 'GET /v1/pages/*?filter_properties',
      retrieveAPageProperty:
        'GET /v1/pages/*/properties/{name}?start_cursor&page_size',
      retrieveComment: 'GET /v1/comments/*',
      retrieveDatabase: 'GET /v1/databases/*',
      retrievePageMarkdown: 'GET /v1/pages/*/markdown?include_transcript',
    },
    writes: {
      deleteABlock: 'DELETE /v1/blocks/*',
      deleteAComment: 'DELETE /v1/comments/*',
      movePage: 'POST /v1/pages/*/move',
      patchPage: 'PATCH /v1/pages/*',
    },
  },
  {
    // Webhook actions are left out: one call makes several requests.
    packageName: '@pikku/addon-shopify',
    title: 'Shopify',
    credential: 'SHOPIFY_CREDENTIALS',
    origin: 'https://*.myshopify.com',
    configure: (host) => ({ publicFields: { shopDomain: host } }),
    authenticate: (key) => ['x-shopify-access-token', key],
    check: { action: 'listProducts', input: { limit: 1 } },
    reads: {
      getCustomer: 'GET /admin/api/2024-01/customers/*.json',
      getOrder: 'GET /admin/api/2024-01/orders/*.json',
      getProduct: 'GET /admin/api/2024-01/products/*.json',
      listCustomers:
        'GET /admin/api/2024-01/customers.json?limit&since_id&query',
      listOrders: 'GET /admin/api/2024-01/orders.json?limit&status&since_id',
      listProducts:
        'GET /admin/api/2024-01/products.json?limit&since_id&collection_id',
    },
    writes: {
      adjustInventory: 'POST /admin/api/2024-01/inventory_levels/adjust.json',
      cancelOrder: 'POST /admin/api/2024-01/orders/*/cancel.json',
      createCustomer: 'POST /admin/api/2024-01/customers.json',
      createOrder: 'POST /admin/api/2024-01/orders.json',
      createProduct: 'POST /admin/api/2024-01/products.json',
      deleteCustomer: 'DELETE /admin/api/2024-01/customers/*.json',
      deleteOrder: 'DELETE /admin/api/2024-01/orders/*.json',
      deleteProduct: 'DELETE /admin/api/2024-01/products/*.json',
      updateCustomer: 'PUT /admin/api/2024-01/customers/*.json',
      updateOrder: 'PUT /admin/api/2024-01/orders/*.json',
      updateProduct: 'PUT /admin/api/2024-01/products/*.json',
    },
  },
]
