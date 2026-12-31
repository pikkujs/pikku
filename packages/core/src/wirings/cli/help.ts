/** Help is a command-level request only before the end of options. */
export function hasCLIHelpFlag(args: string[]): boolean {
  for (const arg of args) {
    if (arg === '--') break
    if (arg === '--help' || arg === '-h') return true
  }
  return false
}

export function shouldShowCLIHelp(args: string[], path: string[]): boolean {
  return hasCLIHelpFlag(args) || (args.length === 0 && path.length === 0)
}
