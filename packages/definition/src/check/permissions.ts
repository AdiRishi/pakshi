import { isPermissionName, type Needs, partNames, permissionsIn } from "../site/permissions.ts";
import type { SiteDefinition } from "../site/site.ts";

type Checked = Omit<SiteDefinition, "handlers"> & Partial<Pick<SiteDefinition, "handlers">>;

/** Every name of a permission has to be one that this site has, wherever it is written. */
export function checkPermissions(site: Checked) {
  const { permissions = {}, roles = {}, accounts, handlers } = site;
  const known = permissionsIn({ ...site, permissions: {} });
  const own = Object.keys(permissions);
  const isThere = (name: string) =>
    name === "staff.edit" || own.includes(name) || [...known.keys()].some((one) => one === name);
  const unknown = (place: string, names: readonly string[]) =>
    names
      .filter((name) => !isThere(name))
      .map(
        (name) =>
          `${place} has "${name}", and this site has no such permission. Write a collection or a part of Pakshi and what they may do there, as in "${example(site)}".`,
      );
  const namesIn = (needs: Needs) => (needs === "any staff" ? [] : [needs].flat());

  return [
    ...own.flatMap((name) =>
      !isPermissionName(name)
        ? [`permissions has "${name}". Write two words with a dot, as in "results.read".`]
        : partNames.has(name.slice(0, name.indexOf("."))) ||
            [...known.keys()].some((one) => one === name)
          ? [`permissions has "${name}", and Pakshi has that name itself. Choose another one.`]
          : [],
    ),
    ...Object.entries(roles).flatMap(([name, { can }]) => [
      ...(name === "owner"
        ? ['roles has "owner", and every site has that one. Choose another name.']
        : []),
      ...(can.length ? [] : [`roles.${name} can do nothing. Name at least one permission.`]),
      ...(can.includes("staff.edit")
        ? [`roles.${name} has "staff.edit", and only an owner has it. Remove it.`]
        : []),
      ...unknown(`roles.${name}`, can),
    ]),
    ...Object.entries(accounts?.fields ?? {}).flatMap(([name, field]) =>
      "changeNeeds" in field && field.changeNeeds !== undefined
        ? unknown(`accounts.${name}`, [field.changeNeeds])
        : [],
    ),
    ...(handlers?.actions ?? []).flatMap(({ name, needs }) =>
      unknown(`needs of the button ${name}`, namesIn(needs)),
    ),
    ...(handlers?.reports ?? []).flatMap(({ name, needs }) =>
      unknown(`needs of the report ${name}`, namesIn(needs)),
    ),
    ...(handlers?.pages ?? []).flatMap(({ name, needs }) =>
      unknown(`needs of the Studio page ${name}`, namesIn(needs)),
    ),
    ...(handlers?.tiles ?? []).flatMap(({ name, needs }) =>
      unknown(`needs of the tile ${name}`, namesIn(needs)),
    ),
  ];
}

const example = ({ collections }: Checked) => `${Object.keys(collections)[0] ?? "people"}.edit`;
