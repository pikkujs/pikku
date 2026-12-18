# Pikku connectors

Connect a business account once and approve each use separately. A project can research an account before it has a running application or a deployment.

A trusted host authenticates the owner, selects project and consumer identities, and supplies reviewed connector operations. Only pass the resulting tools to the agent. Grant creation, the credential store, OAuth registrations and operation implementations belong to the host. A tool has no credential argument or editable target. Its implementation must use the supplied resource and return only the approved data.

## Local credentials

```ts
import { approveConnector, credentialConnection } from '@pikku/connectors'

const source = await credentialConnection<{ apiKey: string }>(credentials, {
  ...project, credential: 'sheets', userId: owner.id, scopes: ['read'],
})
const grant = approveConnector(source, {
  credential: 'sheets',
  operations: {
    columns: {
      effect: 'read', scopes: ['read'],
      execute: ({ apiKey }, sheetId) => sheets(apiKey).columns(sheetId),
    },
  },
}, {
  consumer: { ...project, purpose: 'research', runId },
  resource: approvedSheetId,
  operations: ['columns'],
  expiresAt: Date.now() + 600_000,
})
```

Pass `research: { ...project, grant }` to `runHarness`. Its agent can call `research.execute('columns')`. The harness binds the grant to the actual workflow ID and revokes it on exit. On resume the host must resolve a fresh handle from still-valid approval. For application use, approve a separate consumer with `purpose: 'application'`, `stageId` and `stageType`. Call `grant.forConsumer(verifiedConsumer)` only with server-derived identity and revoke the handle when its approval ends.

## OAuth without a control plane

Use `localConnections({ project, credentials, registrations, origin })` with a stable project and organization ID, an HTTPS origin and a private Pikku CredentialService. Each trusted registration supplies the connector's OAuth credential metadata, client credentials, issuer, approved scopes and the account lookup fields in `registrationsSchema`. Register the exact route `/auth/connectors/<registrationId>/callback` with a provider that enforces S256 PKCE.

1. Authenticate and authorize the owner before handling any request. Use `local.target(registrationId)` and `local.connections.start(target, owner.id)` to open the consent URL.
2. Route the start and callback GETs on that origin to `local.handle(request, owner.id)` under the same authenticated session. The provider returns to the host.
3. Display the account and project from `local.connections.status(target, owner.id)`. On explicit confirmation pass `{ ...target, confirmationId }` and the owner ID to `local.connections.confirm`.
4. Show the connected account. Only request a read when the owner selects what to share. For a registered reader use `researchAction` in the trusted host. For an application use `stageAction` with an independently authorized stage target and a reviewed binding. See the [broker guide](../addon-broker/README.md). Disconnecting invalidates access even if remote revocation fails.

The local lock coordinates one process sharing the same credential service. Multi-process hosts must supply a shared lock to `OAuthConnections`. Use encrypted storage for persistent credentials. LocalCredentialService is ephemeral. Existing API keys are pinned to their original value and require fresh approval after replacement.

## Offering a read in chat

Add an optional `research` entry to a trusted OAuth registration. Approve only read-only provider scopes and a reviewed, side-effect-free JSON GET endpoint. Get the policy fingerprint and public fields from `connections.readers()`. Show the operation, account and resource before requesting access. Changing the reader requires a fresh approval.

The example uses a fixed GET. To invoke a pinned add-on service, include its `packageName`, `operation`, trusted `input` and any required nonsecret `variables`. Its request must still match the registered URL.

```json
{
  "label": "Design files",
  "description": "Read the names of pages in the file you choose.",
  "packageName": "@example/design",
  "links": ["https://design.example/file/"],
  "url": "https://api.design.example/files/{id}",
  "fields": [["pages", "name"]]
}
```

For a fixed account overview, omit links and use a constant URL. The reader extracts a single identifier after an approved link prefix. It follows no redirects and returns only selected strings and numbers, up to 40 distinct items. Keep personal data and secrets out of the selected fields.
