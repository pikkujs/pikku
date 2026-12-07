---
'@pikku/react-email': patch
---

Translucent colours are written as `rgba()`, a longhand class is no longer overridden by a shorthand written after it, a
value holding `;` is kept whole, and a `className` beside a spread or beside a `style` that is not an object fails the
build with its file and line instead of crashing or silently dropping styles.
