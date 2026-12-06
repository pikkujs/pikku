import { emailStyles } from '@pikku/react-email/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [emailStyles({ theme: 'theme.css' })],
  build: {
    target: 'es2022',
    minify: false,
    // a rebuild writes over the last one, so dist is never empty while the watch build runs
    emptyOutDir: false,
    lib: { entry: 'src/index.ts', formats: ['es'] },
    rollupOptions: {
      // only react is installed in production: the email components and @pikku/react-email are bundled in
      external: (id) =>
        /^react(-dom)?(\/|$)/.test(id) || id.startsWith('node:'),
      output: { entryFileNames: '[name].js' },
    },
  },
})
