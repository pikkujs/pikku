import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CheckFiles } from '@pikku/core/check'
import { findSourceFiles } from '../../utils/find-source-files.js'

/** A project's files as checks see them. Each is read, and each pattern searched, once. */
export class ProjectFiles implements CheckFiles {
  private texts = new Map<string, Promise<string | undefined>>()
  private searches = new Map<string, Promise<string[]>>()

  constructor(readonly root: string) {}

  exists(path: string): boolean {
    return existsSync(join(this.root, path))
  }

  read(path: string): Promise<string | undefined> {
    let text = this.texts.get(path)
    if (!text) {
      text = readFile(join(this.root, path), 'utf8').catch((error) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
        throw error
      })
      this.texts.set(path, text)
    }
    return text
  }

  async find(pattern: string): Promise<string[]> {
    let found = this.searches.get(pattern)
    if (!found) {
      found = findSourceFiles(this.root, ['.'], [], pattern).then((files) =>
        files.map((file) =>
          file.slice(this.root.length + 1).replaceAll('\\', '/')
        )
      )
      this.searches.set(pattern, found)
    }
    // A copy: the list is shared, and a check may sort its own.
    return [...(await found)]
  }
}
