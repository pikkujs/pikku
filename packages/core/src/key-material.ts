// Apart from crypto-utils so that a caller needing only the check does not load
// TextEncoder: the schema generator evaluates modules in an engine without it.
import { WeakKeyMaterialError } from './errors/errors.js'

/** Shortest key material, in characters, that the `*WithKeyMaterial` helpers accept. */
export const MIN_KEY_MATERIAL_LENGTH = 32

/**
 * Refuses key material shorter than {@link MIN_KEY_MATERIAL_LENGTH}. HKDF does no
 * stretching, so a short secret would be brute-forceable.
 *
 * @param name - The secret's name, used in the error message (the value is never included).
 * @param keyMaterial - The material to check.
 * @throws WeakKeyMaterialError when the material is too short.
 */
export const assertStrongKeyMaterial = (
  name: string,
  keyMaterial: string
): void => {
  if (keyMaterial.length < MIN_KEY_MATERIAL_LENGTH) {
    throw new WeakKeyMaterialError(
      name,
      MIN_KEY_MATERIAL_LENGTH,
      keyMaterial.length
    )
  }
}
