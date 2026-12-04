/**
 * The line of a frontend asset manifest that re-exports an ssr frontend's
 * server, written by the CLI and read back by a provider.
 */
export const frontendServerExport = (specifier: string): string =>
  `export { default as frontendServer } from '${specifier}'`

/** Matches a `frontendServerExport` line, capturing its specifier. */
export const FRONTEND_SERVER_EXPORT_PATTERN =
  /^export \{ default as frontendServer \} from '(.+)'$/m
