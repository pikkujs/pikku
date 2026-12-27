export function postgresVirtualColumnProblem(
  versionNumber: string
): string | undefined {
  if (!(Number(versionNumber) >= 180000))
    return 'Virtual computed columns require PostgreSQL 18 or later. Use stored: true on older servers.'
}
