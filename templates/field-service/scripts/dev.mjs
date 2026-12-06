// `bun run dev`: builds the emails once, keeps rebuilding them while the app runs, and starts `pikku dev`.
// The app renders the built emails and re-reads them when the build changed, so an edit shows on the next send.
import { spawn, spawnSync } from 'node:child_process'

const built = spawnSync('bun', ['run', 'emails:build'], { stdio: 'inherit' })
if (built.status !== 0) process.exit(built.status ?? 1)

const watcher = spawn('bun', ['run', 'emails:watch'], { stdio: 'inherit' })
const app = spawn('bunx', ['--bun', 'pikku', 'dev'], { stdio: 'inherit' })
const stop = () => {
  watcher.kill()
  app.kill()
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop)
process.on('exit', stop)
app.on('exit', (code) => process.exit(code ?? 0))
watcher.on('exit', (code) => {
  if (code)
    console.error(
      `the emails watch build exited with ${code}; run bun run emails:build after a change`
    )
})
