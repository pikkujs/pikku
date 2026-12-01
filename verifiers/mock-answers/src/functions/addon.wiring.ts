import { wireAddon } from '#pikku/addon'

// The smallest addon fixture there is: the one the other verifiers use. It
// declares `goodbye` (`expose: true`, output `{ message }`) and `hello` (not
// exposed), so the mock feature has one function to answer and one to leave alone.
wireAddon({
  name: 'ext',
  package: '@pikku/templates-function-addon',
  expose: true,
})
