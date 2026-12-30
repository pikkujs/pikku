import type { TypesMap } from '../types-map.js'

/**
 * NOTE: Code generation normally belongs in @pikku/cli, not the inspector.
 * This is here because the schema generator needs the custom types content
 * as a virtual TypeScript source file (in-memory, no disk write) so that
 * ts-json-schema-generator can discover inline/custom types from typesMap.
 */

export function sanitizeTypeName(name: string): string {
  const sanitized = name.replace(/[^a-zA-Z0-9_$]/g, '_')
  return /^[0-9]/.test(sanitized) ? `_${sanitized}` : sanitized
}

const CLASSIFICATION_WRAPPERS = new Set(['Private', 'Pii', 'Secret'])

function findMatchingAngleBracket(type: string, startIndex: number): number {
  let depth = 0
  for (let i = startIndex; i < type.length; i += 1) {
    const char = type[i]
    if (char === '<') {
      depth += 1
      continue
    }
    if (char === '>' && (i === 0 || type[i - 1] !== '=')) {
      depth -= 1
      if (depth === 0) {
        return i
      }
    }
  }
  return -1
}

function stripClassificationWrappers(type: string): string {
  let output = ''
  let index = 0

  while (index < type.length) {
    const char = type[index]
    if (!/[A-Za-z_$]/.test(char)) {
      output += char
      index += 1
      continue
    }

    let end = index + 1
    while (end < type.length && /[A-Za-z0-9_$]/.test(type[end])) {
      end += 1
    }

    const identifier = type.slice(index, end)
    if (CLASSIFICATION_WRAPPERS.has(identifier) && type[end] === '<') {
      const closingIndex = findMatchingAngleBracket(type, end)
      if (closingIndex !== -1) {
        const inner = type.slice(end + 1, closingIndex)
        output += stripClassificationWrappers(inner)
        index = closingIndex + 1
        continue
      }
    }

    output += identifier
    index = end
  }

  return output
}

/**
 * A type whose text names a placeholder generic (`Name`, `In`, `Out`, `Key`)
 * inside brackets is the type parameter of a generic that was never given an
 * argument, which the schema program cannot resolve. A project type that
 * happens to carry one of those names (an `Out[]` of a declared `Out`) is not
 * a placeholder, and skipping it dropped the schema without a diagnostic, so a
 * word counts only when the typesMap has no declaration under that name.
 */
function hasUndefinedGeneric(typesMap: TypesMap, type: string): boolean {
  if (!/\[.*\]/.test(type)) return false
  return (type.match(/\b(Name|In|Out|Key)\b/g) ?? []).some((word) => {
    try {
      return !typesMap.getTypeMeta(word).path
    } catch {
      return true
    }
  })
}

function emittableCustomTypes(typesMap: TypesMap) {
  return Array.from(typesMap.customTypes.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .filter(([_name, { type }]) => !hasUndefinedGeneric(typesMap, type))
}

/**
 * The names `generateCustomTypes` declares, in the order it declares them. A
 * file that imports from the shared custom-types file uses this to know which
 * names exist there.
 */
export function customTypeNames(typesMap: TypesMap): string[] {
  return emittableCustomTypes(typesMap)
    .filter(
      ([originalName, { type }]) =>
        sanitizeTypeName(originalName) !== stripClassificationWrappers(type)
    )
    .map(([originalName]) => sanitizeTypeName(originalName))
}

export interface GenerateCustomTypesOptions {
  /**
   * Turns the absolute path of a type's source file into the specifier the
   * import line uses. Left out, the absolute path is used as-is — fine for the
   * in-memory source the schema generator compiles, wrong for a file on disk.
   */
  resolveImportPath?: (absolutePath: string) => string
}

export function generateCustomTypes(
  typesMap: TypesMap,
  requiredTypes: Set<string>,
  { resolveImportPath = (path) => path }: GenerateCustomTypesOptions = {}
) {
  // A contract may name JSONValue without the project importing it, as the
  // type inferred from `z.record(z.string(), Json)` does.
  let needsJSONValue = false
  const typeDeclarations = emittableCustomTypes(typesMap).map(
    ([originalName, { type, references }]) => {
      const name = sanitizeTypeName(originalName)
      references.forEach((refName) => {
        if (
          refName !== '__object' &&
          !refName.startsWith('__object_') &&
          !CLASSIFICATION_WRAPPERS.has(refName)
        ) {
          requiredTypes.add(refName)
        }
      })

      const typeString = stripClassificationWrappers(type)
      const typeNameRegex = /\b[A-Z][a-zA-Z0-9]*\b/g
      // Each name once: a large type repeats the same few names thousands of times.
      const potentialTypes = new Set(typeString.match(typeNameRegex))

      potentialTypes.forEach((typeName) => {
        if (
          typeString.includes(`"${typeName}"`) ||
          [
            'Pick',
            'Omit',
            'Partial',
            'Required',
            'Record',
            'Readonly',
          ].includes(typeName)
        ) {
          return
        }

        let typeMeta: ReturnType<TypesMap['getTypeMeta']> | undefined
        try {
          typeMeta = typesMap.getTypeMeta(typeName)
        } catch {
          // Type not found in map (ambient/builtin type)
        }
        if (typeMeta?.path) {
          requiredTypes.add(typeMeta.originalName)
        } else if (typeName === 'JSONValue') {
          needsJSONValue = true
        }
      })

      if (name === typeString) return null
      return `export type ${name} = ${typeString}`
    }
  )

  const importsByPath = new Map<string, Set<string>>()
  for (const typeName of requiredTypes) {
    if (CLASSIFICATION_WRAPPERS.has(typeName)) continue
    try {
      const typeMeta = typesMap.getTypeMeta(typeName)
      if (typeMeta.path) {
        if (!importsByPath.has(typeMeta.path)) {
          importsByPath.set(typeMeta.path, new Set())
        }
        importsByPath.get(typeMeta.path)!.add(typeMeta.originalName)
      }
    } catch {
      // Type not found in map
    }
  }

  const importLines = Array.from(importsByPath.entries()).map(
    ([path, types]) =>
      `import type { ${Array.from(types).join(', ')} } from '${resolveImportPath(path)}'`
  )
  if (needsJSONValue) {
    importLines.push(`import type { JSONValue } from '@pikku/core/utils'`)
  }

  return `${importLines.join('\n')}\n\n${typeDeclarations.filter(Boolean).join('\n')}`
}
