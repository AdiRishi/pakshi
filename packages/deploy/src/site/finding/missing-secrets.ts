import { companiesOf, requiredSecrets, type SiteDefinition } from "@repo/definition";

export interface MissingSecrets {
  /** The site can't work without these, so nothing is deployed before they have a value. */
  readonly required: readonly string[];
  /** Nobody can pay with these companies yet. The site goes online all the same. */
  readonly payments: readonly {
    readonly title: string;
    readonly currencies: readonly string[];
    readonly keys: readonly string[];
  }[];
}

/**
 * The secrets that a site needs and that nobody has set, by the names of those that its two Workers
 * have. The site keeps what its own code reads, and the Runtime everything else.
 */
export function findMissingSecrets(
  definition: SiteDefinition,
  known: { readonly site: readonly string[]; readonly runtime: readonly string[] },
): MissingSecrets {
  return {
    required: requiredSecrets(definition).filter(
      (name) => !known[definition.secrets.includes(name) ? "site" : "runtime"].includes(name),
    ),
    payments: companiesOf(definition).flatMap(({ keys, ...company }) => {
      const missing = keys.filter((key) => !known.runtime.includes(key));
      return missing.length ? [{ ...company, keys: missing }] : [];
    }),
  };
}
