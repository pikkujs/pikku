# @pikku/addon-altcha

## 0.0.4

### Patch Changes

- 9f33cfd: An addon is a connection unless its `pikku.config.json` has `"addon": { "extension": true }`. An addon that ships tables, agents, workflows, harnesses or Studio screens without it fails `pikku all` with PKU923, which names what it found. The published addon meta carries the flag as `package.extension`, and `pikku new addon --ui` writes it.
- Updated dependencies [7e59d26]
- Updated dependencies [f94d02a]
- Updated dependencies [1ecc75b]
- Updated dependencies [382dc58]
- Updated dependencies [7762181]
- Updated dependencies [3d3decf]
- Updated dependencies [38efe5f]
- Updated dependencies [1106fa4]
- Updated dependencies [43af444]
- Updated dependencies [bd69e42]
- Updated dependencies [7762181]
- Updated dependencies [7d89452]
- Updated dependencies [1106fa4]
- Updated dependencies [81b4e3a]
- Updated dependencies [b7795e4]
- Updated dependencies [bc2d77d]
- Updated dependencies [38efe5f]
- Updated dependencies [db3652b]
- Updated dependencies [fe5ce90]
- Updated dependencies [1ec5dbd]
- Updated dependencies [1106fa4]
- Updated dependencies [a001d76]
- Updated dependencies [b144576]
  - @pikku/core@0.12.176
  - @pikku/kysely@0.13.55

## 0.0.3

### Patch Changes

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.
- Updated dependencies [757c808]
- Updated dependencies [eeb87ec]
- Updated dependencies [c4b5307]
- Updated dependencies [d758611]
- Updated dependencies [13806d4]
- Updated dependencies [92388cb]
- Updated dependencies [c338992]
- Updated dependencies [f3e1500]
- Updated dependencies [05597fd]
- Updated dependencies [cb15d73]
  - @pikku/core@0.12.171
  - @pikku/kysely@0.13.52

## 0.0.2

### Patch Changes

- 694b260: The published package now ships `.pikku/addon/pikku-custom-types.gen.d.ts`, which its RPC map declarations import. Without it, a project with `skipLibCheck` saw every RPC's input and output as `any`. The build now runs `pikku dist` after `tsc` instead of copying files by hand, so the rest of the generated meta ships too.
- 4443455: Update dependencies to their latest versions. The packages that use better-auth now require 1.7.29 or newer. `pikku validate` reports an error for a project on an older better-auth. `pikku db` no longer wraps the database it hands the auth factory to silence Better Auth's schema check, which 1.7.29 runs on first use.
- Updated dependencies [b6537c1]
- Updated dependencies [1f7bcb9]
- Updated dependencies [aaa22ea]
- Updated dependencies [59a6219]
- Updated dependencies [e212b3e]
- Updated dependencies [5eb6060]
- Updated dependencies [4443455]
- Updated dependencies [659bddc]
- Updated dependencies [5612afc]
- Updated dependencies [d290fa8]
- Updated dependencies [5e8129e]
- Updated dependencies [a1667b5]
- Updated dependencies [82b3c3e]
- Updated dependencies [31f0f30]
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167
  - @pikku/kysely@0.13.49

## 0.0.1

### Patch Changes

- 3350927: New `@pikku/addon-altcha`: a self-hosted ALTCHA proof-of-work captcha. `captcha:getChallenge` issues a signed challenge that expires in five minutes, and `captcha:verifyChallenge` refuses a missing, invalid, expired or reused payload with `CAPTCHA_INVALID`, `CAPTCHA_EXPIRED` or `CAPTCHA_REUSED` (422). The optional `ALTCHA_COST` variable (default 5000, two to four seconds in a desktop browser) sets the difficulty. It ships the `captcha_used_challenge` table as a `defineTables` declaration and a `using-altcha` skill.
- cc30eba: The ALTCHA used-challenge table stores `expiry` as a `timestamptz` instead of an epoch-millisecond `integer`, which Postgres's 32-bit `integer` column cannot hold.
- Updated dependencies [6da4140]
- Updated dependencies [cbfc133]
- Updated dependencies [5bee160]
- Updated dependencies [4ea43c5]
- Updated dependencies [fa51478]
- Updated dependencies [21eb299]
- Updated dependencies [57ddb6d]
- Updated dependencies [2d788a3]
  - @pikku/core@0.12.161
  - @pikku/kysely@0.13.47
