# @pikku/addon-broker

## Exact versions and project reads

`connectorVersions(packageName)` lists bundled versions. Set `Binding.version` for a named installation and check its current approval in the host's `authorize` callback on every use. Only host code supplies bindings, including any public fields. Never pass credentials through public fields. Approved transport resolves the credential at execution time.

For a project-hosted operation, parse the release's declarations with `publishedAddons`, then compare with `previewAddonChanges`. Approve changes with the release. Each installation names one package and exact version. A changed declaration requires a new version. The host owns the project and stage selection and must recheck the active deployment before each read.

`addonViews` produces public descriptors. Their revision identifies a view in one deployment and conveys no authority. Pass the approved manifest and selected descriptor to `readAddonView`. Its callback must execute the named read as the current member with the supplied scope cap. Return only declared fields. Embed the returned document with an empty iframe sandbox. This renderer supports scalar reports and runs no third-party scripts. See `templates/online-shop/studio-addons.json`.

Private library for a trusted Node host. One broker can serve many projects. The build pins package names and versions in the bundled inventory. The first authorized operation imports a package and indexes its exported functions. Concurrent first calls share the pending import. Loaded modules stay in memory until the process exits.

## Discovery and access

Use the host registry for discovery. The bundled inventory pins the releases the broker can execute. A registry result grants no access. Before dispatch, authorize the account, operation and resource for the current project and caller. Keep the approved account identity fixed when resolving a credential. Replacing the account requires fresh approval.

A project can run research before an application exists. Pass only the tools from a read-only, expiring run grant to the agent. Revoke the grant on exit, including failure. A stage needs a separate grant, even for the same account. The host supplies the credential store, audit service and transport.

Use `localConnections` for one process. For multiple processes, use `OAuthConnections` with a shared lock covering refresh, pending approvals and disconnect. Only the authenticated member can use a personal connection. On departure revoke the connection for that membership.

## OAuth hosts

Studio and Control Plane call `researchAction` for a registered read. Select the reader, authenticated account and project in host code. Use the same values when the owner answers in chat or Work.

```ts
import { researchAction, stageAction } from '@pikku/addon-broker'

const read = (action: 'request' | 'approve' | 'decline', requestId?: string) =>
  researchAction(
    connections,
    target,
    owner.id,
    reader.policy,
    { action, requestId, resource: selectedLink },
    audit
  )

const request = await read('request')
// On an authenticated owner decision for this exact pending request
if (request.state === 'needsApproval' && ownerApproved) {
  await read('approve', request.requestId)
}

// Separately authorized application account and stage
await stageAction(
  connections,
  stageTarget,
  owner.id,
  reviewedBinding,
  { action: 'request', resource: selectedJob },
  audit,
  'agent'
)
```

Derive the initiator from trusted execution context. For a rule change send `{ action: 'rule', rule: 'ask' }`, `allow` or `deny` through the corresponding entry point. Granting access for future requests does not run a pending request. A failed operation consumes its approval. Check provider state before attempting another write. See [the OAuth tests](test/approvals.test.ts) for replay and failure cases.

## Accounts with a key

`KeyCalls` makes one call with an account's API key. Decide who may call what before you use it, and keep the record yourself.

```ts
import { KeyCalls } from '@pikku/addon-broker'

const calls = new KeyCalls()
calls.services() // each service, its actions and whether an action only reads
const address = calls.address('@pikku/addon-shopify', typedAddress)

await calls.test({ packageName, address, key }) // accepted, rejected or untested
const result = await calls.call({ packageName, address, action, input, key })
```

Store the address that `address()` returned together with the key, and never take it from whoever asks for an action: it decides where the key is sent.

`key` is a function that returns the stored key. It runs only after the request the connector built has matched the service's profile in `src/profiles.ts`. A profile states the service's address, where the key goes, and the one request each action may make. Each id in the address is exactly the field of the input it belongs to, so a rule or an approval can rely on the input. A name with `/`, `\`, `?`, `#`, `%` or `;` in it is refused: use the table's id instead. An action that is not listed cannot be called, and neither can one with a field its connector would drop without saying so.

`output` is what the connector made of the service's answer. Treat it as untrusted: it can hold anything the service sends, and a connector may lose an error the service reported inside a successful answer. It is not checked against the connector's own output schema, because several of those refuse what their service really sends.

A failed call has `mayHaveHappened`. When it is true, a write was sent and the service did not clearly refuse it. Check the service before trying again.

Five services have a profile: Airtable, Freshdesk, HubSpot, Notion and Shopify. Their requests are tested against simulated answers only. Try each one with a real account before you offer it to people.

## Addresses people choose

`publicFetch()` is the default transport of `KeyCalls`. It refuses private and reserved addresses, connects to exactly the address it checked, and never follows a redirect. Pass it to `OAuthConnections` or `localConnections` as `send` to cover sign-in requests as well. Try sign-in, refresh and disconnect with a provider before you switch its existing connections: an address or answer it refuses can leave an account that has to be connected again. A server's own configuration can open an exact private host and port with `privateHosts: ['search.home:9200']`. Cloud metadata addresses stay closed.

## Lower-level grants

1. Resolve the authenticated user, organization, project, consumer and connection in the host. A research grant needs a run ID and expiry. An application grant needs its stage ID and type.
2. Select a reviewed `Binding` in host code. Fix the operation, credential name expected by the add-on, scopes, effect, method, exact HTTPS URL including query, and input. Only supply nonsecret variables. Validate resource IDs before constructing URLs. The broker checks the service's method and URL and copies only the content type and body. It requires redirects to fail. The host's `send` implementation must enforce payload constraints, authenticate, respect the request options and bound the response. For bearer tokens use `send: bearerTransport(hostFetch)` with a trusted fetch implementation. Use `project` to return only approved fields.
3. Create `new AddonBroker({ authorize, audit })`. Return `allow`, `ask` or `deny` for every intent. An `ask` throws `ApprovalRequired` before credential access. The host owns the pending request, user interaction and any atomic consumption of a one-time approval.
4. Call `broker.grant(connection, binding, approval)` and pass only the result of `grant.forConsumer(authenticatedConsumer)` to the caller. Revoke the grant when the task ends. See [the executable examples](test/broker.test.ts) for Airtable, Sheets, Gmail and HubSpot with fake transports.

## Inventory and limits

The initial inventory comes from official `@pikku/addon-*` packages using HTTP with runtime dependencies limited to Pikku core and Zod. Upgrades require reviewing the package and its operations. The catalogue test checks pins and declared dependencies. It cannot certify statelessness or inspect arbitrary code for side effects.

`connectors` lists installed packages. Expose only tested bindings to users. The metadata check finds candidate sessionless functions with one declared service and no additional middleware or permission requirements. Each needs a compatible binding before use.

## HTTP execution

The build bundles each pinned package's public exports and Pikku service factories with esbuild. A module-local import binds bare `fetch` calls to the broker. The host's global fetch stays untouched. At runtime the broker runs the declared Zod schemas and builds a fresh service instance for each invocation, including services declared as singletons. The add-on assembles its own HTTP request. The factory receives inert placeholders for the declared credential. The broker reads the real credential only after validating the outgoing request.

The first version supports one HTTP request per invocation. Operations that require additional platform services, sign requests using secret material inside the service, or depend on custom headers need further review. The in-process design requires trusted packages. It does not sandbox code that accesses the network through other APIs.

## Packaging

Run `bun run build` then `bun pm pack --ignore-scripts --destination /private/tmp` from this directory. The private tarball contains all service and function modules and their reduced metadata. The host supplies the core and Zod peers declared in package.json. The add-on dependencies are build inputs and stay in devDependencies.

## Offline compatibility

Run `bun run verify:compatibility > /private/tmp/broker-compatibility.json` with Node 26. The probe requires Node's network permission to be disabled. It fills required fields with synthetic values, captures a request built by the real service, then replays it through an exact method and URL grant with a simulated response. The command checks selected Airtable, Gmail, GitHub, Sheets, HubSpot and Notion operations and writes every candidate's result grouped by package and version. Keep the report out of the bundle.

On the initial 186 pins, 5,054 of 5,546 candidates completed this simulation across 167 packages. Four packages had no candidate functions and another 15 had no passing probes. The report groups incomplete runs by input, service, dispatch, destination, binding or response. For example, NocoDB produced an invalid header name and Telegram interpolated a placeholder into the URL. Some probes need richer fixtures. A pass establishes request construction and simulated processing only. Never promote observed URLs into production policy. Confirm the provider's actual endpoint, scopes, payload and response before offering a binding.

## Verification

Run from this directory after installing the workspace.

- `bun run build` builds TypeScript references and the connector bundles. Rebuild whenever the pinned packages change.
- `bun run test` exercises grants and published functions without provider accounts.
