---
'@pikku/cli': patch
---

`pikku all` seals an addon the first time too. In a folder where nothing had been generated yet, such as a fresh checkout or CI, it stopped with "Its code does not fit in one file", and only a second run worked. What really went wrong while sealing is now shown.
