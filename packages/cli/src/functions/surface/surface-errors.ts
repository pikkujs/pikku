import { ErrorCode } from '@pikku/inspector'
import type { SurfaceError } from './surface-doc.types.js'

/**
 * Prose, like the leaf editorial, for the codes whose diagnostic does not say
 * enough on its own. Every other code still answers `pikku doc`, with its name
 * and its docs page.
 */
const ERROR_EDITORIAL: Partial<
  Record<ErrorCode, Pick<SurfaceError, 'meaning' | 'fix'>>
> = {
  [ErrorCode.DYNAMIC_NAMED_SERVICE]: {
    meaning:
      'Pikku cannot tell which named graph, time series or messaging provider this function needs at deployment time.',
    fix: "Read a literal name like `graph.social` or `messaging.alerts` and pass that value to helpers. For runtime selection, declare `dynamicServices: ['messaging']`, `dynamicServices: ['graph']` or `dynamicServices: ['timeSeries']` on this function. Deployments containing it will include every provider in the listed registry.",
  },
  [ErrorCode.SENT_WITHOUT_MESSAGING]: {
    meaning:
      'The code imports what `wireMessaging` returned and sends with it directly. The message goes around the `messaging` service, so a host that keeps the messages of an app that is being built cannot stop it: it really goes out.',
    fix: 'Take `messaging` from the function services and send with it: `await messaging.slack.send(input)`.',
  },
  [ErrorCode.INVALID_DSL_WORKFLOW]: {
    meaning:
      'A `pikkuWorkflowFunc` body is read statically into a step graph, and this one has a shape the reader cannot follow. The diagnostic quotes the rule it broke. "Could not determine input parameter name" means the second parameter is destructured.',
    fix: 'Take the input as a plain name (`data`), not `{ orderId }`, and read `data.orderId` in the body. Declare `const`/`let` at the top level of the body and assign inside the block. Bind a step result to one name and read its properties, rather than destructuring it. Replace try/catch around steps with `compensate` on the function, and `while`/`for` with `for..of`. Give `workflow.approval` a literal or template string as its reason. Await every workflow call. Move work the graph cannot hold into a pikku function and call it as a step.',
  },
  [ErrorCode.SOURCE_REFERENCE_UNRESOLVED]: {
    meaning:
      'An import or a type in your source does not resolve, so whatever was generated from it would be `any`. This is not a full type check: only names that cannot be found are reported.',
    fix: 'Check the spelling of the name and the path of its import, and that the package it comes from is installed.',
  },
  [ErrorCode.CONTRACT_TYPE_IS_LOOSE]: {
    meaning:
      'The input or output of a function is written as `any` or `unknown`, so nothing can validate it or generate a client for it.',
    fix: "Describe the shape. If the data really is arbitrary, use `JSONValue` from '@pikku/core/utils', or `z.json()` in a schema.",
  },
  [ErrorCode.PROJECT_STRUCTURE_PROBLEM]: {
    meaning:
      'The project is missing something codegen or the app relies on, or two parts of it disagree: a config or package that is not there, a layout or scaffold in the wrong place, two copies of one Pikku package, or an import of a subpath a package does not export. The diagnostic starts with the id of the problem.',
    fix: 'Do what the diagnostic says. `validate.rules` in pikku.config.json sets the severity of the scaffold ids.',
  },
  [ErrorCode.SINGLE_STEP_WORKFLOW]: {
    meaning:
      'The workflow runs at most one RPC step and never sleeps, suspends, waits at an approval or fans out, so it buys nothing a workflow is for.',
    fix: 'Call the function directly, or enqueue it on a queue worker if it must survive a restart.',
  },
  [ErrorCode.DISABLED_FUNCTION_REFERENCED]: {
    meaning:
      'A function declared `disabled` is still used by a wiring, a call or a workflow step.',
    fix: 'Remove what uses it, or remove `disabled`.',
  },
  [ErrorCode.PERMISSION_NEEDS_SKIP_WITHOUT_SESSION]: {
    meaning:
      'A `pikkuPermission` or `pikkuAuth` without `skipWithoutSession` sits on a sessionless function, directly or as a global permission. With no session such a check is not run and the call is refused, so the function cannot serve the anonymous caller it was written for. Always an error. A function with `auth: true` is not reported, nor is a check that cannot be resolved statically, such as one with a spread config or a factory whose body cannot be read.',
    fix: 'If anonymous callers should reach the function, add `skipWithoutSession: true` to the check: with no session it is skipped and passes, so the function decides what that caller may see, normally by limiting its query to public rows. If they should not, require a session with `pikkuFunc` or `auth: true`. A check that must look at the data of an anonymous caller cannot be a permission.',
  },
  [ErrorCode.PERMISSION_DATA_UNUSED]: {
    meaning:
      'A `pikkuPermission` never reads its data argument, so it answers from the session alone. A `pikkuPermission` is for a check on the input, such as loading the row the caller named. A `pikkuAuth` receives only the services and the session, and can be evaluated before the input exists, which is how an agent is offered only the tools its session may use. A warning, or a critical under `--strict-meta` and `pikku validate --strict --codegen`. A handler passed by reference, a rest or destructured argument, and a check that reads a wire other than `session` are not reported.',
    fix: 'Replace `pikkuPermission(async (services, _data, { session }) => ...)` with `pikkuAuth(async (services, session) => ...)`. If the check does need the input, read it. If a call with no session must go through, use `pikkuAuth({ skipWithoutSession: true, func: async (services, session) => ... })`: the check is skipped and passes, so the function decides what that caller may see.',
  },
  [ErrorCode.INVALID_VALUE]: {
    meaning:
      'A value the build reads is not acceptable; the diagnostic names which. The usual case is a `wireAddon` `credentialOverrides` entry that renames an addon credential to a name the project never declares ("targets a credential that does not exist"), which is what `pikku import n8n` writes for a second account of one service (`slack-marketing`, `slack-support`).',
    fix: "Declare that credential with `defineCredential` under the name the override points to (`pikku doc defineCredential`), or point the override at a credential the project already declares. `credentialOverrides` is optional: leave it out when the addon's own credential is enough (`pikku doc CredentialOverrides`).",
  },
  [ErrorCode.UNUSED_FUNCTION]: {
    meaning: 'Nothing wires, exposes or calls this function.',
    fix: 'Use it, or mark it `disabled`. Disabling it can leave what it called unused in turn, so run the build again.',
  },
}

export const buildSurfaceErrors = (): SurfaceError[] =>
  Object.entries(ErrorCode)
    .map(([name, code]) => ({ code, name, ...ERROR_EDITORIAL[code] }))
    .sort((a, b) => a.code.localeCompare(b.code))
