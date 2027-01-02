/**
 * False when a host keeps every value itself (`PIKKU_ENV_FILE=0`): then the
 * CLI neither reads nor writes a `.env` file, nor tells anyone to use one.
 */
export const usesEnvFiles = (
  // eslint-disable-next-line node/no-process-env -- the host says so to the process it starts
  env: Record<string, string | undefined> = process.env
): boolean => env.PIKKU_ENV_FILE !== '0'
