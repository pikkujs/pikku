---
'@pikku/cli': patch
---

`pikku validate` refuses a stylesheet of an app that does not import Tailwind, and hand-written class selectors or `@utility` classes in the Tailwind entry (`app-custom-css`). Apps style with Tailwind classes on the element; the design panel reads those classes.
