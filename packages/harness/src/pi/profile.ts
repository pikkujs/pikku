import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { HarnessInfraError } from '../engine/finding.js'
import type {
  HarnessAgentDeclaration,
  HarnessMcpServer,
} from '../harness.types.js'

/** What a person talking to a harness's agent may use when its declaration does not say. */
export const DEFAULT_TALK_TOOLS = 'read,grep,find,ls'

/** A harness's agent as `piAgent` and `piSession` take it. */
export type PiProfile = {
  model: string
  systemPrompt?: string
  skills?: string[]
  tools?: string
  /** Whether the project's own settings, extensions and MCP servers are trusted. */
  approve: boolean
  extraArgs: string[]
  env: Record<string, string>
}

const refused = (message: string) =>
  new HarnessInfraError('precondition', message)

/** Variables that decide which programs run and what they load: whoever runs the harness sets them. */
const RESERVED_ENV =
  /^(?:PATH|HOME|NODE_OPTIONS|NODE_PATH|PI_CODING_AGENT_DIR|LD_.*|DYLD_.*)$/i

/** Talking loads only what is passed here, and no extension, MCP server or template found elsewhere. */
const TALK_ARGS = ['--no-extensions', '--no-mcp', '--no-prompt-templates']

const refuseUnsafe = (agent: HarnessAgentDeclaration) => {
  const reserved = Object.keys(agent.env ?? {}).filter((name) =>
    RESERVED_ENV.test(name)
  )
  if (reserved.length)
    throw refused(
      `The harness's agent sets ${reserved.join(', ')}, which only whoever runs the harness may set`
    )
  for (const [server, config] of Object.entries(agent.mcp ?? {})) {
    const values = config as unknown as Record<string, object | undefined>
    for (const field of ['env', 'headers'])
      for (const [name, value] of Object.entries(values[field] ?? {}))
        if (String(value).startsWith('!'))
          throw refused(
            `The harness's MCP server ${server} sets ${name} to a value starting with !, which Pi runs as a command`
          )
  }
}

/** The path of `file` inside the package at `root`; a path or link leading out of it is refused. */
const inside = async (root: string, file: string) => {
  const within = (base: string, path: string) => {
    const step = relative(base, path)
    return step !== '..' && !step.startsWith(`..${sep}`) && !isAbsolute(step)
  }
  const path = resolve(root, file)
  if (isAbsolute(file) || !within(resolve(root), path))
    throw refused(
      `The harness's agent names ${file}, which is not inside its package`
    )
  const real = await realpath(path).catch(() => {
    throw refused(`The harness's agent names ${file}, which is not there`)
  })
  if (!within(await realpath(root), real))
    throw refused(
      `The harness's agent names ${file}, which links out of its package`
    )
  return path
}

/** A Pi extension that registers a declaration's MCP servers. */
export const mcpExtension = (servers: Record<string, HarnessMcpServer>) =>
  `export default (pi) => {\n${Object.entries(servers)
    .map(([name, server]) => {
      const config =
        'url' in server && server.url ? { type: 'http', ...server } : server
      return `  pi.registerMcpServer(${JSON.stringify(name)}, ${JSON.stringify(config)})\n`
    })
    .join('')}}\n`

/**
 * Turns a harness's agent declaration into Pi's options. `root` is the root of the package that
 * declares the harness. `build` is the agent a run builds with; `talk` is the one a person talks to,
 * which can only read unless the declaration gives it tools, loads no extension or MCP server and
 * does not trust the project's own. `scratch` is a directory outside the worktree where the
 * extension for the MCP servers is written; a build whose declaration has servers needs it.
 * Variables that decide what runs (`PATH`, `HOME`, `NODE_OPTIONS` and the like) and MCP values Pi
 * would run as a command (`!…`) are refused.
 */
export const piProfile = async ({
  agent,
  root,
  mode,
  scratch,
}: {
  agent: HarnessAgentDeclaration
  root: string
  mode: 'build' | 'talk'
  scratch?: string
}): Promise<PiProfile> => {
  refuseUnsafe(agent)
  const talking = mode === 'talk'
  const prompt = (talking ? agent.talk?.prompt : undefined) ?? agent.prompt
  const tools = talking
    ? (agent.talk?.tools ?? DEFAULT_TALK_TOOLS)
    : agent.tools
  const extensions = await Promise.all(
    (talking ? [] : (agent.extensions ?? [])).map((file) => inside(root, file))
  )
  if (!talking && agent.mcp && Object.keys(agent.mcp).length) {
    if (!scratch)
      throw refused(
        'The agent declares MCP servers, and no scratch directory was given'
      )
    await mkdir(scratch, { recursive: true })
    const path = join(scratch, 'mcp-servers.mjs')
    await writeFile(path, mcpExtension(agent.mcp))
    extensions.push(path)
  }
  return {
    model: agent.model,
    ...(prompt
      ? { systemPrompt: await readFile(await inside(root, prompt), 'utf8') }
      : {}),
    ...(agent.skills || talking
      ? {
          skills: await Promise.all(
            (agent.skills ?? []).map((s) => inside(root, s))
          ),
        }
      : {}),
    ...(tools ? { tools } : {}),
    approve: !talking,
    extraArgs: talking
      ? [...TALK_ARGS]
      : extensions.flatMap((path) => ['-e', path]),
    env: { ...agent.env },
  }
}
