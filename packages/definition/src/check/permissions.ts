import {
  isModuleId,
  isModulePermission,
  isPermissionName,
  type Needs,
  partNames,
  permissionsIn,
} from "../site/permissions.ts";
import type { SiteDefinition } from "../site/site.ts";

type Checked = Omit<SiteDefinition, "handlers"> & Partial<Pick<SiteDefinition, "handlers">>;

/** Every name of a permission has to be one that this site has, wherever it is written. */
export function checkPermissions(site: Checked) {
  const { permissions = {}, roles = {}, accounts, handlers } = site;
  const modules = Object.values(site.modules ?? {});
  const ids = modules.map(({ id }) => id);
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
    ...modules.flatMap(({ id, permissions: grants = {} }, index) => {
      if (!isModuleId(id))
        return [
          `The module "${id}" needs an ID of its own, with a hyphen, such as "acme-reviews".`,
        ];
      if (id.startsWith("pakshi-"))
        return [
          `The module "${id}" can't begin with "pakshi-", because Pakshi's own tables do. Begin the ID with your own name.`,
        ];
      if (ids.indexOf(id) !== index)
        return [`The module "${id}" is there twice. A site can have it once.`];
      return Object.entries(grants).flatMap(([name, label]) =>
        !isModulePermission(id, name)
          ? [
              `The module "${id}" can't declare "${name}". Use its ID and a verb, as in "${id}.edit".`,
            ]
          : !label.trim()
            ? [`Give "${name}" a label that staff can read when they edit roles.`]
            : [],
      );
    }),
    ...own.flatMap((name) =>
      name.includes("-")
        ? [`Only installed modules can declare permissions with a hyphen, such as "${name}".`]
        : !isPermissionName(name)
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
