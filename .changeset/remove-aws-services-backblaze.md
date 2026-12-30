---
'@pikku/core': patch
'@pikku/lambda': patch
'@pikku/deploy': patch
'@pikku/skills': patch
---

What connects Pikku to one product is now an add-on. `@pikku/aws-services`, `@pikku/backblaze`, `@pikku/mongodb`, `@pikku/ai-deepinfra` and the empty `@pikku/kysely-mysql` are removed:

- `S3Content` is in `@pikku/addon-aws-s3/content` and covers Backblaze too.
- The MongoDB services are in `@pikku/addon-mongodb/services`.
- `createDeepInfra` is in `@pikku/addon-deepinfra/models`.
- `AWSSecrets` moved to `@pikku/lambda/secrets`.

`@pikku/addon-altcha` keeps its name and is now published from the add-ons repository.
