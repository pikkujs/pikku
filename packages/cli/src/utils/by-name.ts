/**
 * Sorts folder entries. Node lists a folder in name order, Bun in whatever order
 * the disk keeps it, so a listing whose order decides anything is sorted here.
 */
export const byName = (a: { name: string }, b: { name: string }): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0
