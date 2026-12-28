import { type ListView, openView } from "@repo/ui";
import { z } from "zod";

/** The router turns a search for "7" into a number. */
const text = z.union([z.string(), z.number(), z.boolean()]).pipe(z.coerce.string());

/** What a list shows. It is in the address, so that Back and a shared link show the same. */
export const listAddress = z.object({
  /** One of the lists that stand above the table. */
  list: text.optional().catch(undefined),
  q: text.optional().catch(undefined),
  /** Each filter of this website takes one choice. */
  filters: z.record(z.string(), text).optional().catch(undefined),
  columns: z.array(z.string()).optional().catch(undefined),
});
type ListAddress = z.infer<typeof listAddress>;

export const toView = ({ list, q, filters, columns }: ListAddress, first: string): ListView => ({
  ...openView({ id: list ?? first, name: "", view: {} }),
  search: q ?? "",
  filters: Object.fromEntries(
    Object.entries(filters ?? {}).map(([name, choice]) => [name, { choices: [choice] }]),
  ),
  columns: columns ?? null,
});

/** The first of the choices of a filter that takes one. */
export const chosenIn = ({ filters }: ListView, name: string) => {
  const value = filters[name];
  return value && "choices" in value ? (value.choices[0] ?? null) : null;
};

export function toAddress(view: ListView): ListAddress {
  const chosen = Object.keys(view.filters).flatMap((name) => {
    const choice = chosenIn(view, name);
    return choice === null ? [] : [[name, choice] as const];
  });
  return {
    list: view.id,
    ...(view.search && { q: view.search }),
    ...(chosen.length > 0 && { filters: Object.fromEntries(chosen) }),
    ...(view.columns && { columns: [...view.columns] }),
  };
}
