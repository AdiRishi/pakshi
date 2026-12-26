/**
 * What is wrong with some names of a module, or `null`. They are for the whole site, so each has the ID
 * of its module in front, and no two can be the same.
 */
export function faultInNames(id: string, kind: string, names: readonly string[]) {
  for (const [place, name] of names.entries()) {
    if (!name.startsWith(`${id}.`))
      return `The ${kind} "${name}" of the module ${id} has to begin with "${id}.".`;
    if (names.indexOf(name) !== place) return `The module ${id} has the ${kind} "${name}" twice.`;
  }
  return null;
}
