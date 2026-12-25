import { ownPartsIn, type OwnPart } from './own-parts.js'

type Node = { type: string; [key: string]: any }

type Problem = {
  /** The opening tag. */
  node: Node
  kind: 'control' | 'look'
  message: string
}

/** Elements every component library has a component for. */
const CONTROLS = new Set([
  'button',
  'details',
  'dialog',
  'input',
  'meter',
  'progress',
  'select',
  'table',
  'textarea',
])

/** The page itself, which no component can stand in for. */
const PAGE = new Set(['html', 'body'])

/** `components/ui`, however it is imported. */
const UI_FOLDER = /(?:^|\/)components\/ui(?:\/|$)/

const SAY_WHY = 'or say why above it: `own-part: <reason>`'

/** Utilities that change how a component looks, not where it sits. */
const LOOK =
  /^(?:bg|font|border(?!-spacing)|rounded|shadow|ring|outline|fill|stroke|tracking|leading|opacity|from|via|to|decoration)(?:-|$)|^(?:italic|underline|uppercase|lowercase|capitalize|line-through)$|^text-(?!(?:start|end|left|right|center|justify|pretty|balance|wrap|nowrap|ellipsis|clip)$)/

/** `md:hover:!bg-ink` gives `bg-ink`; a colon inside `[...]` or `(...)` is not a variant's. */
const utilityOf = (token: string): string => {
  let depth = 0
  let start = 0
  for (let i = 0; i < token.length; i++) {
    if ('[('.includes(token[i]!)) depth++
    else if ('])'.includes(token[i]!)) depth--
    else if (token[i] === ':' && depth === 0) start = i + 1
  }
  return token.slice(start).replace(/^[!-]+/, '')
}

/** The strings in a `className` that can be classes, not the ones a condition compares or a lookup names. */
const classesIn = (node: unknown): string[] => {
  if (Array.isArray(node)) return node.flatMap(classesIn)
  if (!node || typeof (node as Node).type !== 'string') return []
  const n = node as Node
  switch (n.type) {
    case 'Literal':
      return typeof n.value === 'string' ? [n.value] : []
    case 'TemplateElement':
      return [n.value.cooked ?? '']
    case 'BinaryExpression':
      return n.operator === '+' ? classesIn([n.left, n.right]) : []
    case 'MemberExpression':
      return classesIn(n.object)
    case 'ConditionalExpression':
      return classesIn([n.consequent, n.alternate])
    case 'Property':
      return n.key.type === 'Identifier' && !n.computed
        ? [n.key.name, ...classesIn(n.value)]
        : classesIn([n.key, n.value])
    default:
      return Object.entries(n).flatMap(([key, child]) =>
        key === 'parent' ? [] : classesIn(child)
      )
  }
}

const attribute = (tag: Node, name: string): Node | undefined =>
  tag.attributes.find(
    (a: Node) => a.type === 'JSXAttribute' && a.name.name === name
  )

/** The first name in `Card` or `Menu.Item`, the one that is imported. */
const importedName = (name: Node): string =>
  name.type === 'JSXMemberExpression' ? importedName(name.object) : name.name

/** `button` for `<button>` and for `<motion.button>`; undefined for a component. */
const elementName = (name: Node): string | undefined => {
  const last = name.type === 'JSXMemberExpression' ? name.property : name
  return last.type === 'JSXIdentifier' && /^[a-z]/.test(last.name)
    ? last.name
    : undefined
}

const elementProblem = (tag: Node, name: string): Problem | undefined => {
  if (CONTROLS.has(name)) {
    if (name === 'input' && attribute(tag, 'type')?.value?.value === 'hidden') {
      return undefined
    }
    return {
      node: tag,
      kind: 'control',
      message: `\`<${name}>\` is made by hand. Use the component library's, ${SAY_WHY}.`,
    }
  }
  if (PAGE.has(name)) return undefined
  const styled = ['className', 'style'].find((a) => attribute(tag, a))
  if (styled) {
    return {
      node: tag,
      kind: 'look',
      message: `\`<${name}>\` sets its own \`${styled}\`. Compose components from the library, ${SAY_WHY}.`,
    }
  }
  return tag.attributes.some((a: Node) => a.type === 'JSXSpreadAttribute')
    ? {
        node: tag,
        kind: 'look',
        message: `\`<${name}>\` spreads props that can hide a \`className\` or \`style\`. Name the props, ${SAY_WHY}.`,
      }
    : undefined
}

/** Whether a value can only be text, so a `style` holding it is a prop of the component's own and not CSS. */
const isText = (value: Node | undefined): boolean => {
  switch (value?.type) {
    case 'Literal':
    case 'TemplateLiteral':
      return true
    case 'JSXExpressionContainer':
      return isText(value.expression)
    case 'ConditionalExpression':
      return isText(value.consequent) && isText(value.alternate)
    default:
      return false
  }
}

const blockProblem = (tag: Node, shown: string): Problem | undefined => {
  const look = classesIn(attribute(tag, 'className')?.value)
    .flatMap((text) => text.split(/\s+/))
    .find((token) => LOOK.test(utilityOf(token)))
  const style = attribute(tag, 'style')
  const changed = look ?? (style && !isText(style.value) ? 'style' : undefined)
  return changed
    ? {
        node: tag,
        kind: 'look',
        message: `\`<${shown}>\` has its look changed by \`${changed}\`. Use one of its variants or add one to the library, ${SAY_WHY}.`,
      }
    : undefined
}

/** Whether `inner` is written inside the element `outer` opens. */
const isInside = (inner: Node, outer: Node): boolean => {
  for (let at = inner.parent?.parent; at; at = at.parent) {
    if (at === outer.parent) return true
  }
  return false
}

/**
 * Whether the code starting at `start` is this element, or a statement or JSX
 * expression that comes down to it, as `{open && (` and `const Bar = () => (`
 * do. A formatter moves the element to a later line there. A function with a
 * body, or another element around it, is something else.
 */
const startsWith = (start: number, tag: Node): boolean => {
  for (let at = tag.parent; at; at = at.parent) {
    if (at.range[0] === start) return true
    if (at.range[0] < start || at.type === 'BlockStatement') return false
    if (at !== tag.parent && /^JSX(?:Element|Fragment)$/.test(at.type)) {
      return false
    }
  }
  return false
}

/**
 * What a file makes by hand without saying why, and the `own-part:` comments
 * that excuse nothing. A reason belongs to the first hand-made element in the
 * code right after it, and covers the look of what is inside that element too.
 * A control inside it needs its own.
 */
const judge = (
  problems: Problem[],
  parts: OwnPart[]
): { left: Problem[]; idle: OwnPart[] } => {
  const covered: Node[] = []
  const said = new Set<Problem>()
  const idle = parts.filter((part) => {
    const problem = problems.find(({ node }) => startsWith(part.next, node))
    if (!problem) return true
    if (part.why) {
      said.add(problem)
      covered.push(problem.node)
    }
    return false
  })
  const left = problems.filter(
    (p) =>
      !said.has(p) &&
      !(p.kind === 'look' && covered.some((node) => isInside(p.node, node)))
  )
  return { left, idle }
}

const componentRule = (
  description: string,
  report: (context: any, found: ReturnType<typeof judge>) => void
) => ({
  meta: {
    type: 'problem' as const,
    docs: { description },
  },
  create(context: any) {
    const blocks: string[] = context.settings?.pikku?.blocks ?? []
    const fromLibrary = new Set<string>()
    const problems: Problem[] = []
    return {
      ImportDeclaration(node: Node) {
        const from: string = node.source.value
        if (
          !UI_FOLDER.test(from) &&
          !blocks.some((b) => from === b || from.startsWith(`${b}/`))
        ) {
          return
        }
        for (const { local } of node.specifiers) fromLibrary.add(local.name)
      },
      JSXOpeningElement(node: Node) {
        const element = elementName(node.name)
        const problem = element
          ? elementProblem(node, element)
          : fromLibrary.has(importedName(node.name))
            ? blockProblem(node, context.sourceCode.getText(node.name))
            : undefined
        if (problem) problems.push(problem)
      },
      'Program:exit'() {
        const source = context.sourceCode
        const comments = new Set(
          source.getAllComments().map((c: Node) => c.range[0])
        )
        // text between tags can look like a comment and is shown to the user
        const parts = ownPartsIn(source.text).filter((p) =>
          comments.has(p.start)
        )
        report(context, judge(problems, parts))
      },
    }
  },
})

const reportKind =
  (kind: Problem['kind']) =>
  (context: any, { left }: ReturnType<typeof judge>) => {
    for (const problem of left) {
      if (problem.kind !== kind) continue
      context.report({ node: problem.node, message: problem.message })
    }
  }

export const noRawControl = componentRule(
  'Require controls to come from the component library.',
  reportKind('control')
)

export const noOwnLook = componentRule(
  'Require screens to compose components, without a look of their own.',
  reportKind('look')
)

export const noIdleOwnPart = componentRule(
  'Disallow an `own-part:` comment that excuses nothing.',
  (context, { idle }) => {
    for (const { line } of idle) {
      context.report({
        loc: { line, column: 0 },
        message:
          'Nothing hand-made comes right after this `own-part:`. Remove it, or move it above the element.',
      })
    }
  }
)
