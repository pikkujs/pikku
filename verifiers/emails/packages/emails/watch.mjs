// rebuilds the emails package when a source file changes, for `pikku dev`: dist is never emptied mid-build
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const children = [
  ['vite', ['build', '--watch', '--logLevel', 'warn']],
  ['tsc', ['-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput']],
].map(([command, args]) =>
  spawn('bunx', ['--bun', command, ...args], { cwd: root, stdio: 'inherit' })
)
const stop = () => children.forEach((child) => child.kill())
process.on('SIGTERM', stop)
process.on('exit', stop)
children.forEach((child) => child.on('exit', (code) => process.exit(code ?? 0)))
