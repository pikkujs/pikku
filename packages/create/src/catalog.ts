import { STARTER_TEMPLATE_REF, STARTER_TEMPLATE_SOURCE } from './utils.js'

/** A full app, downloaded whole from its own repository. */
export type Template = {
  kind: 'template'
  name: string
  description: string
  /** giget source of the repository. */
  source: string
  /** Ref downloaded unless `--version` names another. */
  ref: string
  /** Bun workspaces: installed and generated with Bun only. */
  bun: boolean
  /** Remove website-only content after download (see strip.ts). */
  strip: boolean
  /** Older names still accepted by `--template`. */
  aliases?: readonly string[]
}

/** The parts needed to run Pikku in one place, merged onto `recipes/functions`. */
export type Recipe = {
  kind: 'recipe'
  name: string
  description: string
  supports: readonly string[]
}

export const DEFAULT_TEMPLATE = 'starter'

export const TEMPLATES: readonly Template[] = [
  {
    kind: 'template',
    name: 'starter',
    description:
      'The opinionated Pikku Studio starter — backend + SDK + frontend scaffolds + pikkuScenario e2e',
    source: STARTER_TEMPLATE_SOURCE,
    ref: STARTER_TEMPLATE_REF,
    bun: true,
    strip: false,
    aliases: ['starter-template', 'cloud'],
  },
  {
    kind: 'template',
    name: 'online-shop',
    description:
      'An online shop — catalogue, basket, Stripe checkout workflow, emails, React + Tailwind frontend',
    source: 'gh:pikkujs/template-online-shop',
    ref: 'pikku-0.13',
    bun: true,
    strip: true,
  },
  {
    kind: 'template',
    name: 'nextjs-full',
    description: 'A Nextjs simple book application',
    source: 'gh:pikkujs/nextjs-app-starter',
    ref: 'main',
    bun: false,
    strip: false,
  },
]

const recipe = (
  name: string,
  description: string,
  supports: readonly string[]
): Recipe => ({ kind: 'recipe', name, description, supports })

export const RECIPES: readonly Recipe[] = [
  recipe('aws-lambda', 'An aws-lambda template for HTTP and Scheduled tasks', [
    'http',
    'scheduled',
  ]),
  recipe('aws-lambda-websocket', 'A Serverless WebSocket template', [
    'channel',
  ]),
  recipe('cloudflare-websocket', 'A Cloudflare Workers WebSocket template', [
    'channel',
    'http',
  ]),
  recipe('bullmq', 'A BullMQ Redis-based queue template', ['queue']),
  recipe('cloudflare-workers', 'A Cloudflare Workers template', [
    'http',
    'scheduled',
  ]),
  recipe('express', 'An Express template', ['http', 'scheduled', 'sse']),
  recipe('express-middleware', 'An Express Middleware template', [
    'http',
    'scheduled',
    'sse',
  ]),
  recipe('fastify', 'A Fastify template', ['http', 'sse']),
  recipe('fastify-plugin', 'A Fastify Plugin template', ['http', 'sse']),
  recipe('mcp-server', 'A Model Context Protocol server template', ['mcp']),
  recipe('nextjs', 'A Nextjs helloworld template', ['http', 'fullstack']),
  recipe(
    'tanstack',
    'A TanStack Start frontend served by pikku from one origin',
    ['http', 'fullstack']
  ),
  recipe('pg-boss', 'A PostgreSQL-based queue template using pg-boss', [
    'queue',
  ]),
  recipe('bun', 'A Bun (Bun.serve) template', ['http', 'channel', 'scheduled']),
  recipe('uws', 'A uWebSockets.js template', ['http', 'channel', 'scheduled']),
  recipe('ws', 'A ws template', ['http', 'channel', 'scheduled']),
  recipe('cli', 'A CLI application template', ['cli']),
  recipe(
    'mesh-rpc-pg',
    'A two-server mesh RPC template with PostgreSQL deployment discovery',
    ['http', 'mesh-rpc']
  ),
  recipe(
    'mesh-rpc-redis',
    'A two-server mesh RPC template with Redis deployment discovery',
    ['http', 'mesh-rpc']
  ),
  recipe('workflows-pg-boss', 'A PostgreSQL pg-boss based workflow template', [
    'http',
    'workflows',
  ]),
  recipe('workflows-bullmq', 'A BullMQ Redis-based workflow template', [
    'http',
    'workflows',
  ]),
  recipe('ai-postgres', 'An AI agent template with PostgreSQL storage', [
    'http',
    'sse',
  ]),
  recipe('functions', 'Only the shared functions, without a runtime', []),
  recipe(
    'messaging-whatsapp',
    'A WhatsApp messaging template using Baileys (listener)',
    []
  ),
]

export class UnknownChoiceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnknownChoiceError'
  }
}

const findTemplate = (name: string) =>
  TEMPLATES.find((t) => t.name === name || t.aliases?.includes(name))
const findRecipe = (name: string) => RECIPES.find((r) => r.name === name)

const known = () =>
  `Templates: ${TEMPLATES.map((t) => t.name).join(', ')}. Recipes: ${RECIPES.map((r) => r.name).join(', ')}.`

/**
 * What `--template` / `--recipe` ask for. `--template` also accepts a recipe
 * name, as it did before recipes were a separate choice; a template name given
 * to `--recipe` is refused, since it would not be what the flag says.
 */
export function resolveChoice({
  template,
  recipe,
}: {
  template?: string
  recipe?: string
}): Template | Recipe | undefined {
  if (template && recipe) {
    throw new UnknownChoiceError(
      'Pass either --template or --recipe, not both.'
    )
  }
  if (recipe) {
    const found = findRecipe(recipe)
    if (found) return found
    if (findTemplate(recipe)) {
      throw new UnknownChoiceError(
        `"${recipe}" is a template, not a recipe: pass --template ${recipe}.`
      )
    }
    throw new UnknownChoiceError(`Unknown recipe "${recipe}". ${known()}`)
  }
  if (template) {
    const found = findTemplate(template) ?? findRecipe(template)
    if (found) return found
    throw new UnknownChoiceError(`Unknown template "${template}". ${known()}`)
  }
  return undefined
}

export const defaultTemplate = () => findTemplate(DEFAULT_TEMPLATE)!
