/**
 * Where a wiring's middleware is registered: the application's namespace, then
 * the package the wired function comes from.
 * See `a-mounted-addon-route-keeps-the-app-middleware.md`.
 */
export const wiringNamespaces = (
  packageName: string | null
): (string | null)[] => (packageName === null ? [null] : [null, packageName])
