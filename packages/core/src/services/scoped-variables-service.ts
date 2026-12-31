import type { VariablesService } from './variables-service.js'

/**
 * A read-only view of a {@link VariablesService} limited to an allow-list of
 * names, for code that should see only the variables it declared. Reading a
 * name outside the list throws, `getAll` returns only the listed names, and
 * every write method throws.
 */
export class ScopedVariablesService implements VariablesService {
  constructor(
    private variables: VariablesService,
    private allowedNames: Set<string>
  ) {}

  private assertAllowed(name: string): void {
    if (!this.allowedNames.has(name)) {
      throw new Error(`Access denied to variable: ${name}`)
    }
  }

  get<T = string>(name: string) {
    this.assertAllowed(name)
    return this.variables.get<T>(name)
  }

  getVariables<T extends Record<string, unknown> = Record<string, unknown>>(
    names: (keyof T & string)[]
  ) {
    names.forEach((n) => this.assertAllowed(n))
    return this.variables.getVariables<T>(names)
  }

  getAll = async () => {
    const all = await this.variables.getAll()
    return Object.fromEntries(
      Object.entries(all).filter(([name]) => this.allowedNames.has(name))
    )
  }

  has(name: string) {
    this.assertAllowed(name)
    return this.variables.has(name)
  }

  set(_name: string, _value: unknown): never {
    throw new Error('set is not allowed in scoped variables service')
  }

  delete(_name: string): never {
    throw new Error('delete is not allowed in scoped variables service')
  }
}
