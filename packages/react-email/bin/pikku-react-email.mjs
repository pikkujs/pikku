#!/usr/bin/env node
// pikku-react-email build | compile | watch, run from an emails package.
//
//   build    compiles the paraglide messages, builds dist/index.js with vite and writes the declarations
//   compile  compiles the messages only (before `tsc`)
//   watch    keeps the package built while you edit it.
//
// Vite rebuilds dist/index.js on a change (the package's build keeps emptyOutDir false, so dist is never empty
// while it does), tsc rewrites the declarations, and the paraglide messages are compiled again when messages/
// changes. A running app has already imported dist, so restart it to send the edited email.
import { spawn } from 'node:child_process'
import { existsSync, watch } from 'node:fs'
import { join } from 'node:path'
import { compileMessages } from '../dist/esm/messages.js'

const command = process.argv[2]
if (!['build', 'compile', 'watch'].includes(command ?? '')) {
  console.error('Usage: pikku-react-email build | compile | watch')
  process.exit(command ? 1 : 0)
}

const root = process.cwd()

const run = (bin, args) =>
  new Promise((resolve) => {
    spawn(bin, args, { cwd: root, stdio: 'inherit' })
      .on('error', (error) => {
        console.error(error.message)
        resolve(1)
      })
      .on('exit', (code) => resolve(code ?? 1))
  })

if (command === 'compile') {
  await compileMessages(root)
  process.exit(0)
}

if (command === 'build') {
  await compileMessages(root)
  let code = await run('vite', ['build', '--logLevel', 'warn'])
  if (code === 0 && existsSync(join(root, 'tsconfig.build.json'))) {
    code = await run('tsc', ['-p', 'tsconfig.build.json'])
  }
  process.exit(code)
}

await compileMessages(root)
let timer
if (existsSync(join(root, 'messages'))) {
  watch(join(root, 'messages'), () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      compileMessages(root).catch((error) => console.error(error))
    }, 100)
  }).on('error', (error) => console.error(error))
}

const children = [
  ['vite', ['build', '--watch', '--logLevel', 'warn']],
  ...(existsSync(join(root, 'tsconfig.build.json'))
    ? [
        [
          'tsc',
          ['-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput'],
        ],
      ]
    : []),
].map(([bin, args]) => spawn(bin, args, { cwd: root, stdio: 'inherit' }))
const stop = () => children.forEach((child) => child.kill())
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('exit', stop)
children.forEach((child) =>
  child
    .on('error', (error) => {
      console.error(error.message)
      process.exit(1)
    })
    .on('exit', (code) => process.exit(code ?? 0))
)
