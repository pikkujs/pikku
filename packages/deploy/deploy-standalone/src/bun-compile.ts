/** Shared by standalone deployments and the CLI's direct entrypoint builds. */
export function bunCompileArgs(target?: string): string[] {
  const args = ['build', '--compile']
  if (process.env.PIKKU_COMPILE_AOT !== '0') {
    // AOT switches both off by default. Keep the existing runtime config lookup.
    args.push('--aot', '--compile-autoload-dotenv', '--compile-autoload-bunfig')
  }
  if (target) args.push(`--target=${target}`)
  return args
}
