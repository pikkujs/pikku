import { join } from 'node:path'
import type {
  CompilerServices,
  CompilerWire,
  PikkuCompiler,
} from '@pikku/core/compiler'
import { LocalMetaService } from '@pikku/core/services/local-meta'
import type {
  Config,
  SingletonServices,
} from '../../../../types/application-types.js'
import { loadProjectMeta } from '../../../checks/index.js'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'
import {
  isScaffoldWriteGuarded,
  writeFileInDir,
  removeFileInDir,
} from '../../../utils/file-writer.js'
import { ProjectFiles } from '../../validate/project-files.js'
import { discover, type CompilerEntry } from './discover.js'
import { publishOutputs } from './outputs.js'

type Project = Pick<
  Config,
  | 'rootDir'
  | 'sourceDirs'
  | 'ignoreFiles'
  | 'outDir'
  | 'resolvedScaffoldDir'
  | 'packageMappings'
>

export async function runProjectCompilers(
  config: Project,
  logger: SingletonServices['logger'],
  phase: PikkuCompiler['phase'],
  builtins: CompilerEntry[] = []
) {
  const base =
    phase === 'beforeInspection' ? config.resolvedScaffoldDir! : config.outDir
  const dir = join(base, 'compilers')
  if (isScaffoldWriteGuarded(dir)) return
  const services: CompilerServices = {
    files: new ProjectFiles(config.rootDir),
    logger: {
      info: (message) => logger.info(message),
      warn: (message) => logger.warn(message),
      debug: (message) => logger.debug(message),
    },
  }
  const fixed = new Map<string, string | undefined>()
  const outputs = new Map<string, string>()
  let meta: Awaited<ReturnType<typeof loadProjectMeta>> | undefined
  for (const { name, source, compiler, targets } of [
    ...builtins,
    ...(await discover(config)),
  ]) {
    if (compiler.phase !== phase) continue
    const paths = Object.values(targets ?? {})
    for (const file of paths) fixed.set(file, undefined)
    const wire: CompilerWire = {
      importPath: (file) =>
        getFileImportRelativePath(
          paths[0] ?? join(dir, 'index.ts'),
          join(config.rootDir, file),
          config.packageMappings
        ),
      emit(file, content) {
        if (targets) {
          if (!Object.hasOwn(targets, file))
            throw new Error(`Unknown compiler output ${file}`)
          fixed.set(targets[file]!, content)
          return
        }
        if (
          !/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.gen\.ts$/.test(file) ||
          typeof content !== 'string'
        ) {
          throw new Error(
            `Expected a .gen.ts filename and TypeScript source, got ${file}`
          )
        }
        const target = name + '.' + file
        if (outputs.has(target)) throw new Error(`Duplicate output ${target}`)
        outputs.set(target, content)
      },
    }
    try {
      if (compiler.phase === 'beforeInspection') {
        await compiler.func(services, { source }, wire)
      } else {
        meta ??= await loadProjectMeta(
          new LocalMetaService(config.outDir, { strict: true })
        )
        await compiler.func({ ...services, meta }, { source }, wire)
      }
    } catch (error) {
      throw new Error(
        `${source}#${name} (${compiler.title}): ${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      )
    }
  }
  await publishOutputs(logger, dir, outputs)
  for (const [file, content] of fixed) {
    if (content === undefined) await removeFileInDir(logger, file)
    else await writeFileInDir(logger, file, content)
  }
}
