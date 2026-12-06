// `bun run emails:watch`: rebuilds the emails package when a source file or a message changes, for `pikku dev`.
// Vite rebuilds dist/index.js (emptyOutDir stays false, so dist is never empty mid-build), tsc rewrites the
// declarations, and the paraglide messages are compiled again when messages/ changes.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { watch } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../packages/emails/', import.meta.url))
// paraglide is a dependency of the emails package, so it is found from there
const { compile } = await import(
  pathToFileURL(
    createRequire(join(root, 'package.json')).resolve('@inlang/paraglide-js')
  ).href
)
const compileMessages = () =>
  compile({
    project: join(root, 'project.inlang'),
    outdir: join(root, 'src/paraglide'),
    strategy: ['baseLocale'],
    emitTsDeclarations: true,
  })

await compileMessages()

let timer
watch(join(root, 'messages'), () => {
  clearTimeout(timer)
  timer = setTimeout(
    () => compileMessages().catch((error) => console.error(error)),
    100
  )
})

const children = [
  ['vite', ['build', '--watch', '--logLevel', 'warn']],
  ['tsc', ['-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput']],
].map(([command, args]) =>
  spawn('bunx', ['--bun', command, ...args], { cwd: root, stdio: 'inherit' })
)
const stop = () => children.forEach((child) => child.kill())
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('exit', stop)
children.forEach((child) => child.on('exit', (code) => process.exit(code ?? 0)))
