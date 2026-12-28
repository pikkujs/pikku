import { hasCLIHelpFlag } from './help.js'
import type {
  CLIMeta,
  CLIProgramMeta,
  CLICommandMeta,
  CLIPositional,
  CLIOption,
  CLIOptionType,
} from './cli.types.js'
import { pikkuState } from '../../pikku-state.js'

/** "from-plan" → "fromPlan"; the parser accepts either spelling. */
function toCamelCase(str: string): string {
  return str.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
}

function toKebabCase(str: string): string {
  return str.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

/** Options the runner handles itself — never reported as unknown. */
const RESERVED_OPTIONS = new Set(['help'])

/** Naive O(n*m); only ever used to suggest a near-miss option name. */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
    }
    prev = row
  }
  return prev[b.length]
}

/** Returns null beyond a distance of 2. */
function suggestOption(
  typed: string,
  availableOptions: Record<string, CLIOption>
): string | null {
  let best: string | null = null
  let bestDistance = 3

  for (const name of Object.keys(availableOptions)) {
    const kebab = toKebabCase(name)
    const distance = Math.min(
      levenshtein(typed, kebab),
      levenshtein(typed, name)
    )
    if (distance < bestDistance) {
      bestDistance = distance
      best = kebab
    }
  }

  return best
}

// knowledge: decisions/internals/cli-unknown-long-options-warn-instead-of-failing.md
function warnUnknownOption(
  typed: string,
  availableOptions: Record<string, CLIOption>,
  result: ParsedCommand
) {
  if (RESERVED_OPTIONS.has(toCamelCase(typed))) {
    return
  }

  const suggestion = suggestOption(typed, availableOptions)
  result.warnings.push(
    `Unknown option: --${typed} (ignored)` +
      (suggestion ? ` Did you mean --${suggestion}?` : '')
  )
}

/** The result of {@link parseCLIArguments}: which command was named, its positionals and options, and any errors that stop it running. */
export interface ParsedCommand {
  program: string
  commandPath: string[]
  positionals: Record<string, any>
  options: Record<string, any>
  errors: string[]
  /** Non-fatal: the command still runs. */
  warnings: string[]
}

/**
 * A real short-flag cluster is a handful of characters (`-abc`). Anything past
 * this is treated as a single malformed token rather than scanned per
 * character — the parser runs over untrusted CLI-channel frames, and a
 * multi-megabyte `-aaaa…` would otherwise be O(length) work that also pushed
 * one error per character.
 */
const MAX_SHORT_FLAG_CLUSTER = 64

function resolveOptionType(optionDef: CLIOption): CLIOptionType {
  if (optionDef.type) {
    return optionDef.type
  }
  if (typeof optionDef.default === 'boolean') {
    return 'boolean'
  }
  if (typeof optionDef.default === 'number') {
    return 'number'
  }
  return 'string'
}

/**
 * A command's options are keys of its function's input, so the input schema
 * already records what each one is. Reading it here means a declaration never
 * has to repeat — or contradict — the type the function is validated against.
 * An explicit `type` still wins, and an option the schema says nothing about
 * (a program-level option belonging to no function input) is left untouched.
 */
function applySchemaOptionTypes(
  options: Record<string, CLIOption>,
  commandMeta: CLICommandMeta
): Record<string, CLIOption> {
  const properties = commandInputProperties(commandMeta)
  if (!properties) {
    return options
  }

  const typed: Record<string, CLIOption> = { ...options }
  for (const [name, option] of Object.entries(typed)) {
    if (option.type) {
      continue
    }
    const schemaType = optionTypeFromSchema(properties[name])
    if (schemaType) {
      typed[name] = { ...option, type: schemaType }
    }
  }
  return typed
}

function commandInputProperties(
  commandMeta: CLICommandMeta
): Record<string, any> | null {
  const funcMeta = pikkuState(
    commandMeta.packageName ?? null,
    'function',
    'meta'
  )[commandMeta.pikkuFuncId]
  const schemaName = funcMeta?.inputSchemaName
  if (!schemaName) {
    return null
  }
  const schema = pikkuState(
    commandMeta.packageName ?? funcMeta.packageName ?? null,
    'misc',
    'schemas'
  ).get(schemaName)
  const properties = schema?.properties
  return properties && typeof properties === 'object' ? properties : null
}

function optionTypeFromSchema(property: any): CLIOptionType | undefined {
  if (!property || typeof property !== 'object') {
    return undefined
  }
  // An optional field can arrive as a union with null, which is not a shape the
  // parser can read a value into.
  const declared = Array.isArray(property.type)
    ? property.type.filter((entry: unknown) => entry !== 'null')[0]
    : property.type

  switch (declared) {
    case 'array':
      return 'string[]'
    case 'number':
    case 'integer':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'string':
      return 'string'
    default:
      return undefined
  }
}

const BOOLEAN_LITERALS = new Map<string, boolean>([
  ['true', true],
  ['false', false],
  ['1', true],
  ['0', false],
  ['yes', true],
  ['no', false],
])

/**
 * A boolean option is a flag, but `--watch false` is how scripts and CI turn a
 * default-on flag off, so an explicit literal directly after the flag is taken
 * as its value rather than left behind as a positional.
 */
function readBooleanLiteral(raw: string | undefined): boolean | undefined {
  if (raw === undefined) {
    return undefined
  }
  return BOOLEAN_LITERALS.get(raw.toLowerCase())
}

function readOptionValue(raw: string, optionDef: CLIOption): any {
  if (resolveOptionType(optionDef) !== 'string[]') {
    return parseOptionValue(raw, optionDef)
  }
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .map((item) => parseOptionValue(item, optionDef))
}

/** A repeated array option accumulates rather than replacing. */
function assignOptionValue(
  optionArgs: Record<string, any>,
  key: string,
  value: any
) {
  const existing = optionArgs[key]
  if (Array.isArray(existing) && Array.isArray(value)) {
    for (const item of value) existing.push(item)
  } else {
    optionArgs[key] = value
  }
}

type Options = Record<string, CLIOption>
type Commands = Record<string, CLICommandMeta>

/** A group may default to another group before reaching its runnable child. */
function defaultCommand(commands: Commands, inherited: Options) {
  const path: string[] = []
  const options = { ...inherited }
  let command: CLICommandMeta | undefined
  while (true) {
    const entry = Object.entries(commands).find(([, child]) => child.isDefault)
    if (!entry) break
    path.push(entry[0])
    command = entry[1]
    Object.assign(options, command.options)
    commands = command.subcommands ?? {}
  }
  return {
    path,
    command,
    options: command ? applySchemaOptionTypes(options, command) : options,
  }
}

function optionToken(arg: string): boolean {
  return (
    arg.startsWith('-') &&
    arg !== '-' &&
    !/^-(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(arg)
  )
}

/** Returns the number of argv tokens consumed, including any separate value. */
function readFlag(
  arg: string,
  next: string | undefined,
  options: Options,
  result: ParsedCommand,
  allowUnknownValue: boolean
): number {
  const assign = (key: string, option: CLIOption) => {
    if (resolveOptionType(option) === 'boolean') {
      const literal = readBooleanLiteral(next)
      result.options[key] = literal ?? true
      return literal === undefined ? 1 : 2
    }
    if (next === undefined) {
      result.options[key] = true
      return 1
    }
    assignOptionValue(result.options, key, readOptionValue(next, option))
    return 2
  }

  if (arg.startsWith('--')) {
    const equalIndex = arg.indexOf('=')
    const raw = arg.slice(2, equalIndex === -1 ? undefined : equalIndex)
    if (equalIndex === -1 && raw.startsWith('no-')) {
      const positive = toCamelCase(raw.slice(3))
      if (
        Object.hasOwn(options, positive) &&
        resolveOptionType(options[positive]) === 'boolean'
      ) {
        result.options[positive] = false
        return 1
      }
    }
    const key = toCamelCase(raw)
    const option = Object.hasOwn(options, key) ? options[key] : undefined
    if (!option) warnUnknownOption(raw, options, result)
    if (equalIndex !== -1) {
      const value = arg.slice(equalIndex + 1)
      assignOptionValue(
        result.options,
        key,
        option ? readOptionValue(value, option) : parseOptionValue(value)
      )
      return 1
    }
    if (option) return assign(key, option)
    if (allowUnknownValue && next !== undefined && !next.startsWith('-')) {
      result.options[key] = parseOptionValue(next)
      return 2
    }
    result.options[key] = true
    return 1
  }

  if (arg.length > MAX_SHORT_FLAG_CLUSTER) {
    result.errors.push(
      `Unknown option: ${arg.slice(0, MAX_SHORT_FLAG_CLUSTER)}… (too long)`
    )
    return 1
  }
  for (let i = 1; i < arg.length; i++) {
    const name = findLongOption(arg[i], options)
    if (!name) {
      result.errors.push(`Unknown option: -${arg[i]}`)
    } else if (i === arg.length - 1) {
      return assign(name, options[name])
    } else {
      result.options[name] = true
    }
  }
  return 1
}

/**
 * Parses argv against a program's generated CLI metadata.
 *
 * Never throws on bad input: unknown commands and invalid values are returned in
 * `errors`, unknown options in `warnings`. Safe to run on argv from a remote
 * client, since the work done is bounded by the input's length.
 *
 * @param args - The arguments after the program name.
 * @param programName - The program to parse for.
 * @param allMeta - Generated CLI metadata.
 */
export function parseCLIArguments(
  args: string[],
  programName: string,
  allMeta: CLIMeta
): ParsedCommand {
  return parseArguments(args, programName, allMeta).result
}

const hasUnknownOption = ({ errors }: ParsedCommand): boolean =>
  errors.some((error) => error.startsWith('Unknown option:'))

/**
 * Naming a runnable group runs the group when it is given an argument, and its
 * default command otherwise. The two can type a flag differently, which decides
 * whether the next token is the flag's value or an argument. So the default
 * command's reading comes first, and the group's (`groupDepth` is the length of
 * its command path) is used when either one leaves an argument for the group.
 */
function parseArguments(
  args: string[],
  programName: string,
  allMeta: CLIMeta,
  groupDepth?: number
): { result: ParsedCommand; positionals: string[] } {
  const result: ParsedCommand = {
    program: programName,
    commandPath: [],
    positionals: {},
    options: {},
    errors: [],
    warnings: [],
  }

  const positionals: string[] = []
  const parsed = { result, positionals }

  const meta = allMeta.programs[programName]
  if (!meta) {
    result.errors.push(`Program not found: ${programName}`)
    return parsed
  }

  const help = hasCLIHelpFlag(args)
  if (help) result.options.help = true
  let command: CLICommandMeta | undefined
  let commands = meta.commands
  const inherited = { ...meta.options }
  let options = inherited
  let selecting = true
  let fallback = defaultCommand(commands, inherited)
  // The default command's options include the inherited ones, with schema types.
  let flags = fallback.command ? fallback.options : options

  for (let index = 0; index < args.length;) {
    const token = args[index]
    if (token === '--') {
      for (let i = index + 1; i < args.length; i++) positionals.push(args[i])
      break
    }
    if (token === '--help' || token === '-h') {
      index++
      continue
    }
    if (
      optionToken(token) ||
      (token.startsWith('-') &&
        token.length > 1 &&
        findLongOption(token[1], flags))
    ) {
      const next = args[index + 1]
      index += readFlag(
        token,
        next === '--' || next === '--help' || next === '-h' ? undefined : next,
        flags,
        result,
        !selecting || (!!command?.pikkuFuncId && !Object.hasOwn(commands, next))
      )
      continue
    }
    if (selecting && Object.hasOwn(commands, token)) {
      command = commands[token]
      result.commandPath.push(token)
      Object.assign(inherited, command.options)
      options = applySchemaOptionTypes(inherited, command)
      commands = command.subcommands ?? {}
      fallback = defaultCommand(commands, inherited)
      flags =
        fallback.command && result.commandPath.length !== groupDepth
          ? fallback.options
          : options
    } else if (command?.pikkuFuncId) {
      if (selecting && fallback.command && groupDepth === undefined) {
        const depth = result.commandPath.length
        return parseArguments(args, programName, allMeta, depth)
      }
      selecting = false
      flags = options
      positionals.push(token)
    } else {
      result.errors.push(
        `Unknown command: ${[...result.commandPath, token].join(' ')}`
      )
      return parsed
    }
    index++
  }

  if (help) return parsed
  if (
    selecting &&
    fallback.command &&
    command?.pikkuFuncId &&
    groupDepth === undefined
  ) {
    const depth = result.commandPath.length
    const group = parseArguments(args, programName, allMeta, depth)
    // A short option only the default command defines is not the group's.
    const misread = hasUnknownOption(group.result) && !hasUnknownOption(result)
    if (
      !misread &&
      (group.positionals.length > 0 ||
        group.result.commandPath.length !== depth)
    ) {
      return group
    }
  }
  if (
    selecting &&
    fallback.command &&
    result.commandPath.length !== groupDepth
  ) {
    result.commandPath.push(...fallback.path)
    command = fallback.command
    options = fallback.options
  }
  // knowledge: decisions/internals/cli-parse-errors-are-routed-by-message-prefix.md
  if (!command) {
    result.errors.push('Unknown command: ')
  } else if (!command.pikkuFuncId && command.subcommands) {
    result.errors.push(`Missing subcommand: ${result.commandPath.join(' ')}`)
  } else {
    mapPositionalArguments(command.positionals, positionals, result)
    applyOptionDefaults(options, result.options, result)
  }
  return parsed
}

function getCommandMeta(
  meta: CLIProgramMeta,
  path: string[]
): CLICommandMeta | null {
  if (path.length === 0) {
    return null
  }

  let current = meta.commands[path[0]]
  if (!current) {
    return null
  }

  for (let i = 1; i < path.length; i++) {
    if (!current.subcommands?.[path[i]]) {
      return null
    }
    current = current.subcommands[path[i]]
  }

  return current
}

function collectAvailableOptions(
  meta: CLIProgramMeta,
  path: string[]
): Record<string, CLIOption> {
  let options: Record<string, CLIOption> = { ...meta.options }

  if (path.length === 0) {
    return options
  }

  let current = meta.commands[path[0]]
  if (current) {
    options = { ...options, ...current.options }

    for (let i = 1; i < path.length; i++) {
      if (current.subcommands?.[path[i]]) {
        current = current.subcommands[path[i]]
        options = { ...options, ...current.options }
      }
    }
  }

  return options
}

function findLongOption(
  shortFlag: string,
  options: Record<string, CLIOption>
): string | null {
  for (const [name, option] of Object.entries(options)) {
    if (option.short === shortFlag) {
      return name
    }
  }
  return null
}

function parseOptionValue(value: string, optionDef?: CLIOption): any {
  if (!optionDef) {
    if (value === 'true') return true
    if (value === 'false') return false
    if (/^\d+$/.test(value)) return parseInt(value, 10)
    if (/^\d*\.\d+$/.test(value)) return parseFloat(value)
    return value
  }

  const optionType = resolveOptionType(optionDef)
  if (optionType === 'boolean') {
    return readBooleanLiteral(value) ?? false
  }
  if (optionType === 'number') {
    return parseFloat(value)
  }

  if (optionDef.choices && !optionDef.choices.includes(value as never)) {
    // Deliberately not an error here — applyOptionDefaults reports bad choices.
    return value
  }

  return value
}

function mapPositionalArguments(
  positionalDefs: CLIPositional[],
  args: string[],
  result: ParsedCommand
) {
  let argIndex = 0

  for (const def of positionalDefs) {
    if (def.variadic) {
      if (argIndex < args.length) {
        result.positionals[def.name] = args.slice(argIndex)
        argIndex = args.length
      } else if (def.required) {
        result.errors.push(`Missing required argument: ${def.name}`)
      } else {
        result.positionals[def.name] = []
      }
    } else {
      if (argIndex < args.length) {
        result.positionals[def.name] = args[argIndex]
        argIndex++
      } else if (def.required) {
        result.errors.push(`Missing required argument: ${def.name}`)
      }
    }
  }

  if (argIndex < args.length) {
    result.errors.push(
      `Unexpected arguments: ${args.slice(argIndex).join(' ')}`
    )
  }
}

function applyOptionDefaults(
  optionDefs: Record<string, CLIOption>,
  options: Record<string, any>,
  result: ParsedCommand
) {
  for (const [name, def] of Object.entries(optionDefs)) {
    if (!(name in options) && def.default !== undefined) {
      options[name] = def.default
    }

    if (def.required && !(name in options)) {
      result.errors.push(`Missing required option: --${toKebabCase(name)}`)
    }

    if (def.choices && name in options) {
      const value = options[name]
      if (Array.isArray(value)) {
        for (const v of value) {
          if (!def.choices.includes(v)) {
            result.errors.push(
              `Invalid value for --${toKebabCase(name)}: ${v}. Valid choices: ${def.choices.join(', ')}`
            )
          }
        }
      } else if (!def.choices.includes(value)) {
        result.errors.push(
          `Invalid value for --${toKebabCase(name)}: ${value}. Valid choices: ${def.choices.join(', ')}`
        )
      }
    }
  }
}

/** Builds the help text for a program, or for the command at `commandPath`, from its generated metadata. */
export function generateCommandHelp(
  programName: string,
  allMeta: CLIMeta,
  commandPath: string[] = []
): string {
  const lines: string[] = []
  const meta = allMeta.programs[programName]

  if (!meta) {
    return `Program not found: ${programName}`
  }

  if (commandPath.length === 0) {
    lines.push(`Usage: ${programName} <command> [options]`)
    lines.push('')
    lines.push('Commands:')

    for (const [name, cmd] of Object.entries(meta.commands)) {
      if (cmd.hidden) continue
      const desc = cmd.description || ''
      const defaultMarker = cmd.isDefault ? ' (default)' : ''
      lines.push(`  ${name.padEnd(20)} ${desc}${defaultMarker}`)
    }

    if (Object.keys(meta.options).length > 0) {
      lines.push('')
      lines.push('Options:')
      formatOptions(meta.options, lines)
    }
  } else {
    const commandMeta = getCommandMeta(meta, commandPath)
    if (!commandMeta) {
      return `Unknown command: ${commandPath.join(' ')}`
    }

    let usage = `${programName} ${commandPath.join(' ')}`
    if (commandMeta.parameters) {
      usage += ' ' + commandMeta.parameters
    }
    lines.push(`Usage: ${usage} [options]`)

    if (commandMeta.description) {
      lines.push('')
      lines.push(commandMeta.description)
    }

    if (commandMeta.positionals.length > 0) {
      lines.push('')
      lines.push('Arguments:')
      for (const pos of commandMeta.positionals) {
        const marker = pos.required ? '<required>' : '[optional]'
        const variadic = pos.variadic ? '...' : ''
        lines.push(`  ${pos.name}${variadic} ${marker}`)
      }
    }

    if (
      commandMeta.subcommands &&
      Object.keys(commandMeta.subcommands).length > 0
    ) {
      lines.push('')
      lines.push('Subcommands:')
      for (const [name, sub] of Object.entries(commandMeta.subcommands)) {
        if (sub.hidden) continue
        const desc = sub.description || ''
        const defaultMarker = sub.isDefault ? ' (default)' : ''
        lines.push(`  ${name.padEnd(20)} ${desc}${defaultMarker}`)
      }
    }

    const availableOptions = collectAvailableOptions(meta, commandPath)
    if (Object.keys(availableOptions).length > 0) {
      lines.push('')
      lines.push('Options:')
      formatOptions(availableOptions, lines)
    }
  }

  return lines.join('\n')
}

function formatOptions(options: Record<string, CLIOption>, lines: string[]) {
  for (const [name, opt] of Object.entries(options)) {
    let line = '  '
    if (opt.short) {
      line += `-${opt.short}, `
    } else {
      line += '    '
    }
    line += `--${toKebabCase(name)}`

    if (opt.default !== undefined && typeof opt.default !== 'boolean') {
      line += ` <value>`
    }

    line = line.padEnd(30)
    line += opt.description || ''

    if (opt.default !== undefined) {
      line += ` (default: ${JSON.stringify(opt.default)})`
    }

    if (opt.choices) {
      line += ` [choices: ${opt.choices.join(', ')}]`
    }

    lines.push(line)
  }
}
