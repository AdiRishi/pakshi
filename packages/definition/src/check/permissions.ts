import {
  extensionPermissions,
  isModulePermission,
  isPermissionName,
  moduleIdProblem,
  type Needs,
  partNames,
  partPermissions,
  permissionsIn,
} from "../site/permissions.ts";
import type { SiteDefinition } from "../site/site.ts";
import { ownerOf } from "../wire/wire.ts";

type Checked = Omit<SiteDefinition, "handlers"> & Partial<Pick<SiteDefinition, "handlers">>;

/** Every name of a permission has to be one that this site has, wherever it is written. */
export function checkPermissions(site: Checked) {
  const { permissions = {}, roles = {}, accounts, handlers, extensions = [] } = site;
  const modules = Object.values(site.modules ?? {});
  const ids = modules.map(({ id }) => id);
  const extensionIds = extensions.map(({ id }) => id);
  const known = permissionsIn({ ...site, permissions: {}, extensions: [] });
  const own = Object.keys(permissions);
  const available = new Set<string>([
    "staff.edit",
    ...known.keys(),
    ...own,
    ...extensionPermissions(site).keys(),
  ]);
  const builtIn = new Set<string>(partPermissions);
  const unknown = (place: string, names: readonly string[], owner: string | null = null) =>
    names
      .filter(
        (name) =>
          !available.has(name) ||
          (owner !== null && !builtIn.has(name) && ownerOf(name).extension !== owner),
      )
      .map(
        (name) =>
          `${place} has "${name}", and this site has no such permission. Write a collection or a part of Pakshi and what they may do there, as in "${example(site)}".`,
      );
  const namesIn = (needs: Needs) => (needs === "any staff" ? [] : [needs].flat());

  return [
    ...extensions.flatMap(({ id, permissions: grants }, index) => {
      if (extensionIds.indexOf(id) !== index)
        return [`The extension "${id}" is there twice. A site can have it once.`];
      if (id === "shop") return [`"shop" can't be the id of an extension.`];
      if (!/^[a-z0-9][a-z0-9-]*$/u.test(id))
        return [`"${id}" can't be the id of an extension. Use small letters, digits and hyphens.`];
      return Object.entries(grants).flatMap(([name, label]) => {
        if (!isPermissionName(name))
          return [
            `The extension "${id}" can't declare "${name}". Write two words with a dot, as in "tickets.approve".`,
          ];
        if (partNames.has(name.slice(0, name.indexOf("."))) || known.has(`${id}/${name}`))
          return [
            `The extension "${id}" can't declare "${name}". Pakshi already uses that permission.`,
          ];
        if (!label.trim())
          return [`Give "${id}/${name}" a label that staff can read when they edit roles.`];
        return [];
      });
    }),
    ...modules.flatMap(({ id, permissions: grants = {} }, index) => {
      const problem = moduleIdProblem(id);
      if (problem) return [problem];
      if (ids.indexOf(id) !== index)
        return [`The module "${id}" is there twice. A site can have it once.`];
      return Object.entries(grants).flatMap(([name, label]) =>
        !isModulePermission(id, name)
          ? [
              `The module "${id}" can't declare "${name}". Use "${id}." followed by a letter, then only letters, digits or underscores, as in "${id}.hand_over".`,
            ]
          : !label.trim()
            ? [`Give "${name}" a label that staff can read when they edit roles.`]
            : [],
      );
    }),
    ...own.flatMap((name) => {
      if (name.split(".")[0]?.includes("-"))
        return [
          `Only installed modules can declare permissions with a hyphen in the ID. Remove "${name}" from the site's permissions.`,
        ];
      if (!isPermissionName(name))
        return [`permissions has "${name}". Write two words with a dot, as in "results.read".`];
      if (partNames.has(name.slice(0, name.indexOf("."))) || known.has(name))
        return [`permissions has "${name}", and Pakshi has that name itself. Choose another one.`];
      return [];
    }),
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
    ...(handlers?.actions ?? []).flatMap(({ name, collection, needs }) => {
      const { extension } = ownerOf(collection);
      if (ownerOf(name).extension !== extension)
        return [
          `The button "${name}" and its collection "${collection}" must have the same owner.`,
        ];
      return unknown(`needs of the button ${name}`, namesIn(needs), extension);
    }),
    ...(handlers?.audiences ?? []).flatMap(({ name, needs }) =>
      unknown(`needs of the audience ${name}`, namesIn(needs), ownerOf(name).extension),
    ),
    ...(handlers?.reports ?? []).flatMap(({ name, needs }) =>
      unknown(`needs of the report ${name}`, namesIn(needs), ownerOf(name).extension),
    ),
    ...(handlers?.pages ?? []).flatMap(({ name, needs }) =>
      unknown(`needs of the Studio page ${name}`, namesIn(needs)),
    ),
    ...(handlers?.tiles ?? []).flatMap(({ name, needs }) =>
      unknown(`needs of the tile ${name}`, namesIn(needs), ownerOf(name).extension),
    ),
  ];
}

const example = ({ collections }: Checked) => `${Object.keys(collections)[0] ?? "people"}.edit`;
