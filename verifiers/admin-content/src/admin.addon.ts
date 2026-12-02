import { wireAddon } from '#pikku/addon'

wireAddon({
  name: 'admin',
  package: '@pikku/addon-admin',
  expose: true,
  globalContent:
    'administering stored files means listing, linking and deleting files in every bucket the project declares, which no folder of its own covers',
})
