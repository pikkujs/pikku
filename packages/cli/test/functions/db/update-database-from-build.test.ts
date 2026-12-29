/**
 * The tests of `pikku db update` again, with the declaration carried the way a
 * shipped build carries it. The two have to agree on every one of them.
 */
process.env.PIKKU_TEST_UPDATE_FROM_BUILD = '1'
await import('./update-database.test.js')

export {}
