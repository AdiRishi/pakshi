import { navigationFor, permissionOn, type Permission } from "@repo/definition";
import { Section } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { contextFor, useMenuFor } from "../../shell/menu.tsx";
import { useSite, type Site } from "../../shell/site.ts";
import type { Roles } from "./data.ts";
import { words } from "./words.ts";

interface RolePreviewProps {
  id: string;
  studio: Roles["studio"];
  name: string;
  can: readonly Permission[];
  isOwner: boolean;
}

/** The site as the Runtime describes it to somebody with these permissions. */
const siteFor = (site: Site, has: (one: Permission) => boolean): Site => ({
  ...site,
  collections: site.collections.filter(({ name }) => has(permissionOn(name, "read"))),
  accounts: has("people.read") ? site.accounts : null,
  payments: site.payments && has("payments.read"),
  pages: site.pages.filter(({ needs }) => needs.every(has)),
  reports: site.reports.filter(({ needs }) => needs.every(has)),
});

/** The menu that somebody with this role gets, while the owner still decides. */
export function RolePreview({ id, studio, name, can, isOwner }: RolePreviewProps) {
  const text = useWords(words);
  const site = useSite();
  const has = (one: Permission) => isOwner || can.includes(one);
  const chosen = navigationFor(studio, id);
  const { menu, firstPageName } = useMenuFor(contextFor({ ...siteFor(site, has), ...chosen }, has));
  const never = [
    [site.payments && !has("payments.read"), text.anyAmount],
    [site.accounts !== null && !has("people.read"), text.thePeople],
    [!has("settings.edit"), text.theSettings],
    [!isOwner, text.theTeam],
  ] as const;
  const missing = never.flatMap(([isMissing, what]) => (isMissing ? [what] : []));
  return (
    <Section title={text.theirMenu(name)}>
      {chosen.opensOn !== null && <p>{text.opensOn(firstPageName)}</p>}
      <ul aria-label={text.theirMenu(name)} className="border-border grid gap-1.5 border p-3">
        {menu
          .flatMap(({ places }) => places)
          .map((place) => (
            <li key={place.label}>
              <span className="flex items-center gap-2 [&>svg]:size-4">
                {place.icon}
                {place.label}
              </span>
              {"places" in place && (
                <ul className="text-muted-foreground ps-6">
                  {place.places.map((one) => (
                    <li key={one.label}>{one.label}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
      </ul>
      {missing.length > 0 && <p className="text-muted-foreground">{text.never(missing)}</p>}
    </Section>
  );
}
