import { Lang, parse, type SgNode } from '@ast-grep/napi'
import { pikkuCheck } from '@pikku/core/check'

const folders = {
  function: 'functions',
  agent: 'agents',
  permission: 'permissions',
  system: 'systems',
  workflow: 'wirings',
  http: 'wirings',
  queue: 'wirings',
  channel: 'wirings',
  cron: 'wirings',
  cli: 'wirings',
  messaging: 'wirings',
  trigger: 'wirings',
  mcp: 'wirings',
}
type Kind = keyof typeof folders

const factories = new Map<string, Kind>([
  ['pikkuFunc', 'function'],
  ['pikkuVoidFunc', 'function'],
  ['pikkuAtomicFunc', 'function'],
  ['pikkuSessionlessFunc', 'function'],
  ['pikkuListFunc', 'function'],
  ['pikkuSubscribeFunc', 'function'],
  ['pikkuRemoteChannelFunc', 'function'],
  ['pikkuTriggerFunc', 'function'],
  ['pikkuWebhookReceive', 'function'],
  ['pikkuAttentionFunc', 'function'],
  ['pikkuChannelConnectionFunc', 'function'],
  ['pikkuChannelDisconnectionFunc', 'function'],
  ['pikkuChannelFunc', 'function'],
  ['pikkuRemoteQueueJobFunc', 'function'],
  ['pikkuRemoteScheduledJobFunc', 'function'],
  ['pikkuWebhookWorkerFunc', 'function'],
  ['pikkuMCPToolFunc', 'function'],
  ['pikkuMCPResourceFunc', 'function'],
  ['pikkuMCPPromptFunc', 'function'],
  ['pikkuWorkflowComplexFunc', 'workflow'],
  ['pikkuWorkflowFunc', 'workflow'],
  ['pikkuHarnessWorkflowFunc', 'workflow'],
  ['pikkuAgent', 'agent'],
  ['pikkuPermission', 'permission'],
  ['defineSystem', 'system'],
  ['wireHTTP', 'http'],
  ['wireHTTPRoutes', 'http'],
  ['wireQueueWorker', 'queue'],
  ['wireChannel', 'channel'],
  ['wireScheduler', 'cron'],
  ['wireCLI', 'cli'],
  ['wireMessaging', 'messaging'],
  ['wireTrigger', 'trigger'],
  ['wireTriggerSource', 'trigger'],
  ['wireTriggerWebhookSource', 'trigger'],
  ['wireMCPPrompt', 'mcp'],
  ['wireMCPResource', 'mcp'],
])

// Read exported initializers and top-level wiring calls. A call in a handler, a comment or a
// string is not a declaration. Resolve aliases against the importing file.
function declarations(root: SgNode) {
  const aliases = new Map<string, string>()
  const namespaces = new Set<string>()
  for (const statement of root.findAll({
    rule: { kind: 'import_statement' },
  })) {
    const source = statement.field('source')?.text().slice(1, -1)
    if (!source || !/^(?:#pikku|@pikku\/core)(?:\/|$)/.test(source)) continue
    for (const specifier of statement.findAll({
      rule: { kind: 'import_specifier' },
    })) {
      const name = specifier.field('name')?.text()
      if (name) aliases.set(specifier.field('alias')?.text() ?? name, name)
    }
    const ns = statement
      .find({ rule: { kind: 'namespace_import' } })
      ?.find({ rule: { kind: 'identifier' } })
    if (ns) namespaces.add(ns.text())
  }
  const found = new Map<string, Kind>()
  function collect(value: SgNode | null, exportedName?: string) {
    while (
      value &&
      [
        'as_expression',
        'satisfies_expression',
        'parenthesized_expression',
      ].includes(String(value.kind()))
    ) {
      value = value.children().find((node) => node.isNamed()) ?? null
    }
    if (value?.kind() !== 'call_expression') return
    const func = value.field('function')
    if (!func) return
    const ns = func.field('object')?.text()
    const name =
      ns && namespaces.has(ns)
        ? func.field('property')?.text()
        : aliases.get(func.text())
    if (!name || (!exportedName && !name.startsWith('wire'))) return
    const kind = factories.get(name)
    if (kind) found.set(exportedName ?? name, kind)
  }
  for (const statement of root.children()) {
    if (statement.kind() === 'expression_statement') {
      collect(statement.children().find((node) => node.isNamed()) ?? null)
      continue
    }
    if (statement.kind() !== 'export_statement') continue
    const declaration = statement.field('declaration')
    if (declaration?.kind() !== 'lexical_declaration') continue
    for (const variable of declaration.children()) {
      if (variable.kind() !== 'variable_declarator') continue
      collect(variable.field('value'), variable.field('name')?.text())
    }
  }
  return found
}

export const declarationLayout = pikkuCheck({
  title: 'Pikku declarations use their owning directory and file suffix',
  scope: 'package',
  applies: ({ files }) =>
    files.exists('pikku.config.json') && files.exists('src'),
  func: async ({ files }, _data, { report }) => {
    for (const path of await files.find('src/**/*.{ts,tsx}')) {
      if (/\.(?:gen|d|spec|test)\.tsx?$/.test(path)) continue
      const inFunctions = path.startsWith('src/functions/')
      const source = await files.read(path)
      if (source === undefined || (!inFunctions && !source.includes('pikku')))
        continue
      const found = declarations(
        parse(path.endsWith('.tsx') ? Lang.Tsx : Lang.TypeScript, source).root()
      )
      if (inFunctions && !found.size) {
        report.error('function-file-empty', {
          path,
          message: `${path} contains no exported Pikku declaration`,
          fix: 'Use src/functions/<name>.function.ts for a Pikku function. Move pure helpers to lib/, schemas to schemas/ and service classes to services/.',
        })
      }
      for (const [name, kind] of found) {
        const dir = folders[kind]
        if (
          path.startsWith('src/' + dir + '/') &&
          (path.endsWith('.' + kind + '.ts') ||
            path.endsWith('.' + kind + '.tsx'))
        )
          continue
        report.error('declaration-layout', {
          path,
          message: `${path} declares ${name} as ${kind}`,
          fix: `Move ${name} to src/${dir}/<name>.${kind}.ts. Keep nested domain directories and update imports.`,
        })
      }
    }
  },
})
