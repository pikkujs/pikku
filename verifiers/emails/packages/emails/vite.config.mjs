import { emailStyles } from '@pikku/emails/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [emailStyles({ theme: 'theme.css' })],
  build: {
    target: 'es2022',
    minify: false,
    lib: { entry: 'src/index.ts', formats: ['es'] },
    rollupOptions: {
      external: (id) =>
        !id.startsWith('.') && !id.startsWith('/') && !id.startsWith('\0'),
      output: {
        preserveModules: true,
        preserveModulesRoot: 'src',
        entryFileNames: '[name].js',
      },
    },
  },
})
