/**
 * Connect, then use exactly the offered tools.
 *
 * Two people use one addon over its own MCP endpoint, `/mcp/fake-crm`. Each
 * connects their own account to the mock provider, which gives them fixed,
 * distinct tokens and distinct documents, so every assertion can name whose
 * data came back. The wiring offers three reading tools; the addon's
 * `createDocument` is offered nowhere.
 */
import { pikkuFeature, pikkuScenario } from '#pikku/scenario'

const ENDPOINT = '/mcp/fake-crm'
const PROVIDER = 'fake-crm-user'
const LIST = 'fake-crm_listDocuments'
const GET = 'fake-crm_getDocument'
const READ = 'fake-crm_readDocument'
const WRITE = 'fake-crm_createDocument'

const NOT_CONNECTED = 'Connect your Fake CRM account first.'
const ALICE_DATA = ['doc-alice-brief', 'Alice brand brief', 'pottery']
const BOB_DATA = ['doc-bob-notes', 'Bob meeting notes', 'bicycle']

export const credentialMcpPerUserScenario = pikkuScenario<
  void,
  { isolated: true }
>({
  title: 'Each connected user reads only their own documents over MCP',
  description:
    'Alice connects and sees hers; Bob is told to connect, never sees hers, and sees only his once connected',
  tags: ['scenario', 'credential-mcp'],
  func: async (_services, _data, { scenario }) => {
    const alice = await scenario.given('signs alice up', 'signsUpLinkUser', {
      name: 'alice',
    })
    const bob = await scenario.given('signs bob up', 'signsUpLinkUser', {
      name: 'bob',
    })
    const aliceSignIn = await scenario.given(
      "takes alice's token",
      'takesBearerTokenForMcp',
      { email: alice.email, password: alice.password }
    )
    const bobSignIn = await scenario.given(
      "takes bob's token",
      'takesBearerTokenForMcp',
      { email: bob.email, password: bob.password }
    )
    const asAlice = { path: ENDPOINT, token: aliceSignIn.token }
    const asBob = { path: ENDPOINT, token: bobSignIn.token }

    await scenario.when('connects alice', 'linksProvider', {
      user: alice,
      providerId: PROVIDER,
      account: 'alice',
    })

    const aliceList = await scenario.then(
      'alice lists her documents',
      'callsMcpTool',
      { name: LIST, ...asAlice }
    )
    await scenario.then('sees only hers', 'expectsMcpResult', {
      call: aliceList,
      includes: ['doc-alice-brief'],
      excludes: BOB_DATA,
    })
    const aliceDetails = await scenario.then(
      "alice reads a document's details",
      'callsMcpTool',
      { name: GET, args: { id: 'doc-alice-brief' }, ...asAlice }
    )
    await scenario.then('gets her details', 'expectsMcpResult', {
      call: aliceDetails,
      includes: ['Alice brand brief'],
      excludes: BOB_DATA,
    })
    const aliceText = await scenario.then(
      'alice reads its text',
      'callsMcpTool',
      { name: READ, args: { id: 'doc-alice-brief' }, ...asAlice }
    )
    await scenario.then('gets her text', 'expectsMcpResult', {
      call: aliceText,
      includes: ['pottery'],
      excludes: BOB_DATA,
    })

    const bobUnconnected = await scenario.then(
      'bob lists before connecting',
      'callsMcpTool',
      { name: LIST, ...asBob }
    )
    await scenario.then('is told to connect', 'expectsMcpRefusal', {
      call: bobUnconnected,
      reason: NOT_CONNECTED,
      excludes: ALICE_DATA,
    })
    const bobGuessing = await scenario.then(
      "bob asks for alice's document by id before connecting",
      'callsMcpTool',
      { name: READ, args: { id: 'doc-alice-brief' }, ...asBob }
    )
    await scenario.then('is told to connect again', 'expectsMcpRefusal', {
      call: bobGuessing,
      reason: NOT_CONNECTED,
      excludes: ['pottery', 'Alice brand brief'],
    })

    await scenario.when('connects bob', 'linksProvider', {
      user: bob,
      providerId: PROVIDER,
      account: 'bob',
    })
    const bobList = await scenario.then(
      'bob lists his documents',
      'callsMcpTool',
      { name: LIST, ...asBob }
    )
    await scenario.then('sees only his', 'expectsMcpResult', {
      call: bobList,
      includes: ['doc-bob-notes'],
      excludes: ALICE_DATA,
    })
    const bobCrossing = await scenario.then(
      "bob asks for alice's document by id once connected",
      'callsMcpTool',
      { name: READ, args: { id: 'doc-alice-brief' }, ...asBob }
    )
    await scenario.then('finds no such document', 'expectsMcpRefusal', {
      call: bobCrossing,
      reason: 'No such document in your Fake CRM account.',
      excludes: ['pottery', 'Alice brand brief'],
    })
    const aliceAgain = await scenario.then(
      'alice lists again after bob connected',
      'callsMcpTool',
      { name: LIST, ...asAlice }
    )
    await scenario.then('still sees only hers', 'expectsMcpResult', {
      call: aliceAgain,
      includes: ['doc-alice-brief'],
      excludes: BOB_DATA,
    })
    return { isolated: true }
  },
})

export const credentialMcpOfferedToolsScenario = pikkuScenario<
  void,
  { limited: true }
>({
  title: 'The endpoint offers the chosen reading tools and nothing else',
  description:
    'The write tool is neither listed nor callable, and a caller without a sign-in is refused',
  tags: ['scenario', 'credential-mcp'],
  func: async (_services, _data, { scenario }) => {
    const alice = await scenario.given('signs alice up', 'signsUpLinkUser', {
      name: 'alice',
    })
    await scenario.given('connects alice', 'linksProvider', {
      user: alice,
      providerId: PROVIDER,
      account: 'alice',
    })
    const signIn = await scenario.given(
      "takes alice's token",
      'takesBearerTokenForMcp',
      { email: alice.email, password: alice.password }
    )
    const catalogue = await scenario.then('lists the tools', 'listsMcpTools', {
      path: ENDPOINT,
      token: signIn.token,
    })
    await scenario.then(
      'only the reading tools are offered',
      'expectsExactMcpCatalogue',
      { catalogue, exactly: [LIST, GET, READ] }
    )
    const write = await scenario.then(
      'calls the write tool on the endpoint',
      'callsMcpTool',
      {
        name: WRITE,
        args: { name: 'sneaked in' },
        path: ENDPOINT,
        token: signIn.token,
      }
    )
    await scenario.then('is refused there', 'expectsMcpRefusal', {
      call: write,
      reason: 'Tool not found',
      excludes: ['doc-alice-created'],
    })
    const shared = await scenario.then(
      'calls the write tool on the shared endpoint',
      'callsMcpTool',
      { name: WRITE, args: { name: 'sneaked in' }, token: signIn.token }
    )
    await scenario.then('is refused there too', 'expectsMcpRefusal', {
      call: shared,
      reason: 'Tool not found',
      excludes: ['doc-alice-created'],
    })
    const anonymous = await scenario.then(
      'calls a reading tool with no sign-in',
      'callsMcpTool',
      { name: LIST, path: ENDPOINT }
    )
    // `auth` on the wiring refuses the call when it runs. It does not make the
    // transport answer `401`, so the refusal arrives as a tool error.
    await scenario.then('is refused', 'expectsMcpRefusal', {
      call: anonymous,
      reason: 'Authentication required',
      excludes: ALICE_DATA,
    })
    const anonymousCatalogue = await scenario.then(
      'lists the tools with no sign-in',
      'listsMcpTools',
      { path: ENDPOINT }
    )
    // The listing itself is not gated: tool names are readable without a
    // sign-in. An app that must hide them gates the endpoint itself.
    await scenario.then(
      'can still read the tool names',
      'expectsExactMcpCatalogue',
      { catalogue: anonymousCatalogue, exactly: [LIST, GET, READ] }
    )
    const forged = await scenario.then(
      'calls it with a token nobody issued',
      'callsMcpTool',
      { name: LIST, path: ENDPOINT, token: 'not-a-session' }
    )
    await scenario.then('is refused again', 'expectsMcpRefusal', {
      call: forged,
      reason: 'Authentication required',
      excludes: ALICE_DATA,
    })
    const reach = await scenario.then(
      'presents the token elsewhere',
      'triesMcpTokenElsewhere',
      { token: signIn.token!, rpcName: 'fake-crm:createDocument' }
    )
    // Pikku issues no token limited to one MCP endpoint: this one is the user's
    // whole session. An app that needs a narrower token has to issue and check
    // it itself.
    await scenario.then(
      'it is the whole session, and the write stays unexposed',
      'expectsTokenReach',
      { reach, userId: alice.userId }
    )
    return { limited: true }
  },
})

export const credentialMcpFeature = pikkuFeature({
  name: 'Per-user credentials over an addon MCP endpoint',
  description:
    'Connect an account, then reach exactly the offered tools with your own credential',
  tags: ['credential-mcp'],
  scenarios: [credentialMcpPerUserScenario, credentialMcpOfferedToolsScenario],
})
