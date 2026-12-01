import { pikkuSessionlessFunc } from '#pikku/function'

/**
 * What a run is allowed to see in its catalogue. The run test serves it from a
 * plain HTTP server in front of better-auth, so it has no body of its own.
 */
export const whoAmI = pikkuSessionlessFunc({
  expose: true,
  title: 'Who am I',
  description: 'The signed-in user, as the app sees it.',
  func: async () => ({}),
})

/**
 * A call the app gates behind a person's approval. That gate is for an AI agent
 * acting on someone's behalf; a virtual user calls it as the person, so it is
 * offered like any other. The run test serves it from the same HTTP server.
 */
export const signOff = pikkuSessionlessFunc({
  expose: true,
  approvalRequired: true,
  title: 'Sign off',
  description: 'Sign off the work in front of you.',
  func: async () => ({}),
})
