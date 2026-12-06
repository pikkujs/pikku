import { createEmailSource } from '@pikku/react-email/dev'
import { fileURLToPath } from 'node:url'

const source = createEmailSource({
  root: fileURLToPath(new URL('.', import.meta.url)),
  entry: 'src/index.ts',
})

export const renderEmail = async (ref) => (await source.load()).renderEmail(ref)
