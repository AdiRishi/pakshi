import type { MenuEntryDefinition, MenuLabel, MenuLinkDefinition } from "@repo/definition";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { MenuEntry, type MenuLink } from "../contract/staff/menus.ts";

const Entries = Schema.fromJsonString(Schema.Array(MenuEntry));
export const writeEntries = Schema.encodeSync(Entries);
const Kept = Schema.Struct({
  name: Schema.String,
  entries: Entries,
  revision: Schema.String,
  changed_at: Schema.Int,
  changed_by: Schema.NullOr(Schema.String),
});
const readRows = rowsOf(Kept);

/** What staff have changed, also in a menu that the site doesn't have any more. */
export const readKeptMenus = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* readRows(
    sql`SELECT name, entries, revision, changed_at, changed_by FROM pakshi_menus`,
  );
});

/** The menus of this release: as staff left them, or else as the definition has them. */
export const readMenus = Effect.gen(function* () {
  const { menus = {}, languages } = (yield* Call).release.definition;
  const kept = yield* readKeptMenus;
  return Object.entries(menus).map(([name, { label, default: start = [] }]) => {
    const own = kept.find((one) => one.name === name);
    return {
      name,
      label,
      entries: own?.entries ?? start.map((entry, at) => entryFrom(entry, `${at}`, languages)),
      hasDefault: start.length > 0,
      changed: own ? { revision: own.revision, at: own.changed_at, by: own.changed_by } : null,
    };
  });
});

function entryFrom(
  entry: MenuEntryDefinition,
  id: string,
  languages: readonly string[],
): MenuEntry {
  const { items = [] } = entry;
  return {
    ...linkFrom(entry, id, languages),
    items: items.map((item, at) => linkFrom(item, `${id}.${at}`, languages)),
  };
}

function linkFrom(
  link: MenuLinkDefinition | { readonly label: MenuLabel },
  id: string,
  languages: readonly string[],
): MenuLink {
  const inEach = (text: (language: string) => string) =>
    Object.fromEntries(languages.map((language) => [language, text(language)]));
  const { label } = link;
  const own = label === undefined ? null : typeof label === "string" ? inEach(() => label) : label;
  if ("page" in link) return { id, label: own, to: { collection: link.page, id: link.page } };
  if (!("path" in link)) return { id, label: own, to: null };
  // The language is put in when somebody reads the menu, so a language that comes later has it too.
  return { id, label: own, to: { address: { [languages[0] ?? ""]: link.path } } };
}
