/**
 * Loads an optional peer dependency, and says which one is missing and what to
 * do about it, where the runtime would only say it cannot find a module.
 */
export const loadPeer = async <Module>(
  name: string,
  load: () => Promise<Module>,
  neededBy: string
): Promise<Module> => {
  try {
    return await load()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const code = (error as { code?: string }).code
    if (
      (code === 'ERR_MODULE_NOT_FOUND' ||
        code === 'MODULE_NOT_FOUND' ||
        /cannot find (package|module)/i.test(message)) &&
      message.includes(name)
    ) {
      throw new Error(
        `${neededBy} needs "${name}", which is not installed. Add it to the emails package as a devDependency (for example \`bun add -d ${name}\`).`,
        { cause: error }
      )
    }
    throw error
  }
}
