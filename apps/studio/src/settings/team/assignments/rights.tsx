import { labelOf, permissionOn } from "@repo/definition";
import { Facts } from "@repo/ui";

import { useWords } from "../../../i18n/words.ts";
import { useSite } from "../../../shell/site.ts";
import type { Roles } from "../data.ts";
import { words } from "./words.ts";

/** What to call a collection. The site leaves out one that this owner can't open yet. */
export function useCollectionName() {
  const { collections } = useSite();
  return (name: string) => labelOf(name, collections.find((one) => one.name === name) ?? {});
}

/** Gives a function that names a role by its ID. */
export const roleNameIn =
  ({ roles }: Roles) =>
  (id: string) =>
    roles.find((role) => role.id === id)?.label ?? id;

interface RightsProps {
  all: Roles;
  /** The IDs of the assigned roles. */
  roles: readonly string[];
  /** The records that the assignments open. */
  collections: readonly string[];
}

/** What each assigned role can do with the records, and which of them it doesn't open. */
export function Rights({ all, roles, collections }: RightsProps) {
  const text = useWords(words);
  const nameOf = useCollectionName();
  const shown = all.roles.filter(({ id }) => roles.includes(id));
  if (!shown.length) return null;
  return (
    <div className="grid gap-2">
      <h3>{text.allowed}</h3>
      <Facts
        items={shown.map(({ label, can }) => {
          const allowed = all.permissions.filter(
            ({ name }) =>
              can.includes(name) && collections.some((one) => name.startsWith(`${one}.`)),
          );
          const closed = collections.filter((one) => !can.includes(permissionOn(one, "read")));
          return [
            label,
            <>
              {allowed.map((one) => (
                <p key={one.name}>{one.label}</p>
              ))}
              {closed.length > 0 && (
                <p className="text-warning">{text.closed(text.names(closed.map(nameOf)))}</p>
              )}
            </>,
          ];
        })}
      />
    </div>
  );
}
