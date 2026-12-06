#!/usr/bin/env node
// pikku-react-email build | compile | watch, run from an emails package.
//
//   build    compiles the paraglide messages, builds dist/index.js with vite and writes the declarations
//   compile  compiles the messages only (before `tsc`)
//   watch    keeps the package built while `pikku dev` runs.
//
// Run it from the emails package (its `watch` script is `pikku-react-email watch`; `pikku dev` runs that
// script beside the app). Vite rebuilds dist/index.js on a change (the package's build keeps emptyOutDir
// false, so dist is never empty while it does), tsc rewrites the declarations, and the paraglide messages are
// compiled again when messages/ changes. The app reads the rebuilt file on its next send.
import { spawn } from 'node:child_process'
import { existsSync, watch } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const command = process.argv[2]
if (!['build', 'compile', 'watch'].includes(command ?? '')) {
  console.error('Usage: pikku-react-email build | compile | watch')
  process.exit(command ? 1 : 0)
}

const root = process.cwd()

const compileMessages = async () => {
  const project = join(root, 'project.inlang')
  if (!existsSync(project)) return () => {}
  // paraglide is a dependency of the emails package, so it is found from there
  const { compile } = await import(
    pathToFileURL(
      createRequire(join(root, 'package.json')).resolve('@inlang/paraglide-js')
    ).href
  )
  const run = () =>
    compile({
      project,
      outdir: join(root, 'src/paraglide'),
      strategy: ['baseLocale'],
      emitTsDeclarations: true,
    })
  await run()
  return run
}

const run = (bin, args) =>
  new Promise((resolve) => {
    spawn(bin, args, { cwd: root, stdio: 'inherit' }).on('exit', (code) =>
      resolve(code ?? 1)
    )
  })

if (command === 'compile') {
  await compileMessages()
  process.exit(0)
}

if (command === 'build') {
  await compileMessages()
  let code = await run('vite', ['build', '--logLevel', 'warn'])
  if (code === 0 && existsSync(join(root, 'tsconfig.build.json'))) {
    code = await run('tsc', ['-p', 'tsconfig.build.json'])
  }
  process.exit(code)
}

const compileAgain = await compileMessages()
let timer
if (existsSync(join(root, 'messages'))) {
  watch(join(root, 'messages'), () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      Promise.resolve(compileAgain()).catch((error) => console.error(error))
    }, 100)
  })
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
children.forEach((child) => child.on('exit', (code) => process.exit(code ?? 0)))
