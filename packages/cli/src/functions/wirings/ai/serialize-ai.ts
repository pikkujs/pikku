import type { PikkuAIScaffoldOptions } from '../../../../types/config.js'
import { tsLiteral } from '../../../utils/ts-literal.js'

type Leaf = (name: string) => string

const remoteBinding = (
  leaf: Leaf
) => `import { wireRemoteAddon } from '${leaf('addon')}'
import { defineVariable } from '${leaf('variables')}'
import { defineSecret } from '${leaf('secrets')}'
import { z } from 'zod'

export const AIGatewayURL = z.string().url()
export const AIGatewayToken = z.string().min(1)
defineVariable({
  name: 'PIKKU_AI_URL',
  variableId: 'PIKKU_AI_URL',
  displayName: 'AI gateway URL',
  description: 'Base URL of the trusted AI gateway.',
  schema: AIGatewayURL,
})
defineSecret({
  name: 'PIKKU_AI_TOKEN',
  secretId: 'PIKKU_AI_TOKEN',
  displayName: 'AI gateway token',
  description: 'Scoped token for server-side gateway reads.',
  schema: AIGatewayToken,
})
wireRemoteAddon({
  name: 'ai',
  package: '@pikku/addon-ai',
  auth: { secretId: 'PIKKU_AI_TOKEN' },
  serverUrl: async ({ variables }) => {
    const url = new URL(AIGatewayURL.parse(await variables.get('PIKKU_AI_URL')))
    const loopback = ['127.0.0.1', '[::1]'].includes(url.hostname)
    if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
        url.username || url.password || url.search || url.hash)
      throw new Error('Invalid AI gateway endpoint')
    return url.href.endsWith('/') ? url.href.slice(0, -1) : url.href
  },
})
`

const roles = `defineSystemRole({
  aiInferenceClient: {
    description: 'Run approved models and check allowances',
    scopes: ['gateway:inference:invoke', 'gateway:models:read', 'gateway:budgets:read'],
  },
  aiObserver: {
    description: 'Inspect permitted models, prices, limits and usage',
    scopes: ['gateway:models:read', 'gateway:prices:read', 'gateway:budgets:read', 'gateway:usage:read'],
  },
  aiKeyAdministrator: {
    description: 'Inspect, issue, rotate and revoke authorized keys',
    scopes: ['gateway:keys:read', 'gateway:keys:issue', 'gateway:keys:manage'],
  },
  aiPolicyAdministrator: {
    description: 'Manage spending limits and subject policies',
    scopes: ['gateway:budgets:read', 'gateway:budgets:manage', 'gateway:policies:manage'],
  },
  aiBillingReader: {
    description: 'Review prices and export usage',
    scopes: ['gateway:prices:read', 'gateway:usage:read', 'gateway:usage:export'],
  },
  aiReconciliationOperator: {
    description: 'Reconcile usage and replay deliveries',
    scopes: ['gateway:usage:export', 'gateway:usage:reconcile', 'gateway:delivery:manage'],
  },
  aiDeploymentOperator: {
    description: 'Manage approved routes and price snapshots',
    scopes: ['gateway:routes:read', 'gateway:routes:manage', 'gateway:prices:read', 'gateway:prices:manage'],
  },
})
`
const reads = [
  [
    'listModels',
    'get',
    '/v1/models',
    'models',
    'List available models',
    ['after', 'limit'],
  ],
  [
    'getModelCapabilities',
    'get',
    '/v1/model-capabilities/:model',
    'capabilities',
    'Show model capabilities',
    ['model'],
  ],
  [
    'estimateCost',
    'post',
    '/v1/cost-estimates',
    'estimate',
    'Estimate a maximum cost in USD micros',
    ['model', 'inputTokens', 'outputTokens'],
  ],
  [
    'getBudgetStatus',
    'get',
    '/v1/budget-status',
    'budget',
    'Check an allowance',
    ['model'],
  ],
  [
    'getUsageSummary',
    'get',
    '/admin/v1/usage/summary',
    'usage',
    'Summarize usage in a time window',
    ['from', 'until', 'model', 'keyId', 'provider', 'agentId', 'groupBy'],
  ],
] as const

/** Keep authority and model resolution in the addon and the existing agent runner. */
export function serializeAI(
  leaf: Leaf,
  options: PikkuAIScaffoldOptions,
  prefix: string
) {
  if (options.remote) return remoteBinding(leaf)
  const selected = reads.filter(
    ([name]) => name !== 'getBudgetStatus' || options.budgets !== false
  )
  const selection = JSON.stringify(selected.map(([name]) => name))
  const imports = [
    `import { wireAddon } from '${leaf('addon')}'`,
    `import { defineSystemRole } from '${leaf('scopes')}'`,
    "import { createGateway } from '@pikku/addon-ai/database'",
  ]
  if (options.http || options.cli)
    imports.push(`import { ref } from '${leaf('function')}'`)
  if (options.http) imports.push(`import { wireHTTP } from '${leaf('http')}'`)
  if (options.cli)
    imports.push(`import { wireCLI, pikkuCLICommand } from '${leaf('cli')}'`)
  const blocks = [
    imports.join('\n'),
    `wireAddon({
  name: 'ai',
  package: '@pikku/addon-ai',
  auth: true,
${options.rpc ? `  expose: ${selection},\n` : ''}${options.mcp ? `  mcp: ${selection},\n` : ''}})`,
    roles,
    `/** Spread this result into the host's singleton services. */
export function createAIServices(...args: Parameters<typeof createGateway>) {
  return { aiGateway: createGateway(...args) }
}`,
  ]
  if (options.http) {
    for (const [name, method, path] of selected)
      blocks.push(`wireHTTP({
  method: '${method}',
  route: ${tsLiteral(prefix.replace(/\/$/, '') + path)},
  auth: true,
  func: ref('ai:${name}'),
})`)
  }
  if (options.cli) {
    const commands = selected.map(([name, , , command, description, keys]) => {
      const cmd = `pikkuCLICommand({
      description: ${tsLiteral(description)},
      options: { ${keys.map((key) => key + ': { description: ' + tsLiteral(key) + ' }').join(', ')} },
      func: ref('ai:${name}'),
    })`
      return command === 'budget'
        ? `    budget: { description: 'Budget', subcommands: { status: ${cmd} } },`
        : `    ${command}: ${cmd},`
    })
    blocks.push(`wireCLI({
  program: 'pikku-gateway',
  commands: {
${commands.join('\n')}
  },
})`)
  }
  return blocks.join('\n\n') + '\n'
}
