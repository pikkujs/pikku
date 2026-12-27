import type * as React from 'react'

/**
 * Two independent marks of React's development build. The verifier runs this
 * against both builds of the installed React, so a mark React drops fails there
 * instead of passing for production.
 */
export const probeReact = (react: typeof React) => ({
  ownerStack: 'captureOwnerStack' in react,
  frozenElements: Object.isFrozen(react.createElement('i')),
})
