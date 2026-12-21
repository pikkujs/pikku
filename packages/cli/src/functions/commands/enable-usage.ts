/** Shared by setup and repeat runs. Routes use the same prefix as the RPC and agent generators. */
export const scaffoldUsage = (prefix: string) => ({
  rpc: [
    'Set expose: true on the functions you want clients to call. Keep their session, scope and permission checks.',
    `Run pikku all and call POST ${prefix}/rpc/:rpcName with the generated client. Verify that a private function is refused.`,
  ],
  scenarios: [
    'Define a pikkuScenario for a user journey and configure the local environment.',
    'Run pikku all, start pikku dev --coverage, then run pikku scenario run local --coverage in another terminal.',
    'Check that the report covers the functions exercised by the scenario.',
  ],
  ai: [
    'Install @pikku/addon-ai in the backend. Run pikku all and generate the database migration.',
    'Return createAIServices(db, installation) from your singleton services and authenticate each request with the gateway.',
    'Use a local owner key to import a reviewed price snapshot and explicitly enable a route. Public transports are opt-in.',
  ],
  agent: [
    'Configure the model provider and credentials on the server. Set expose: true only for agents intended for clients.',
    `Run pikku all. Send message, threadId and resourceId to POST ${prefix}/rpc/agent/:agentName. Verify a reply in the same thread.`,
  ],
  workflow: [
    'Set expose: true on workflows that need HTTP access. Keep internal workflows private. Scheduling is configured separately with wireScheduler.',
    'Run pikku all. POST /workflow/:workflowName/start with the workflow input in data. Use the returned runId to check GET /workflow/:workflowName/status/:runId.',
  ],
  events: [
    'The events scaffold is a compatibility file. It opens no stream by itself.',
    'Return an authorized topic from a pikkuSubscribeFunc and register it with wireHTTP using method: "get" and sse: true.',
    'Run pikku all. Subscribe with the generated client, publish through eventHub and verify that only authorized subscribers receive the event.',
  ],
  meshRpc: [
    'Configure the mesh transport between trusted backends. For HTTP, configure PIKKU_MESH_SECRET and the JWT service on both sides.',
    'Run pikku all. Call a remote function through the mesh and verify the result via POST /mesh/rpc/:rpcName or the pikku-mesh-rpc queue worker.',
  ],
  webhook: [
    'Configure queue delivery and a test subscriber for an outgoing event declared with defineOutgoingWebhook.',
    'Run pikku all. Call webhookService.send({ url, event, data }) and verify the pikku-outgoing-webhooks worker delivers it to the test subscriber.',
  ],
  remoteJobs: [
    'Configure PIKKU_DISPATCH_SECRET on the receiver and send it in x-pikku-dispatch from the trusted dispatcher.',
    'Run pikku all. POST queueName and data to /__pikku/queue-job or taskName to /__pikku/scheduler-job. Verify the worker or scheduled task runs once for a test delivery.',
  ],
  analytics: [
    'Declare events with defineAnalyticsEvents, then run pikku all to generate the backend ingest. No frontend files were changed.',
    'For local SQLite, run pikku db generate. Review any new migration before running pikku db migrate.',
    'For browser events, check that CORS_ORIGINS allows the frontend origin (scheme, host and port). Keep the origin check enabled.',
    'Optional React setup with @pikku/react and the generated AnalyticsEvent type (clientFiles.typesFile or analytics.gen.ts)',
    `  Add analytics: createAnalytics<AnalyticsEvent>({ endpoint: () => apiUrl() + '${prefix}/analytics' }) to the instance passed to PikkuProvider. Use the API origin and reuse any existing provider and client.`,
    '  In a component, const analytics = usePikkuAnalytics<AnalyticsEvent>() returns the client. Call analytics.event(name, props) for a declared event.',
    `Verify that POST ${prefix}/analytics accepts the expected number of events.`,
  ],
})

export type ScaffoldCommand = keyof ReturnType<typeof scaffoldUsage>
