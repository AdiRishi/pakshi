import { labelOf } from "@repo/definition";
import { readLink } from "@repo/definition/values";
import {
  Call,
  Database,
  type ReadThing,
  rowsOf,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import type { MenuEntry, MenuLink } from "../contract/staff/menus.ts";
import type { EntryName } from "../publishing/draft.ts";
import { draftsOf } from "../publishing/summary.ts";
import { readPages } from "../reading/page-names.ts";
import { pathOf } from "../reading/pages.ts";
import { Collections } from "../schema/collections.ts";
import { forStaff } from "../texts/staff/index.ts";
import { readersClock, titleColumn, titleReader } from "../titles/title.ts";
import { pagesIn } from "./get.ts";
import { readMenus, textFor, writeEntries, writtenFor } from "./stored.ts";

const keyOf = ({ collection, id }: EntryName) => JSON.stringify([collection, id]);

const readRows = rowsOf(
  Schema.Struct({
    id: Schema.String,
    title: Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])),
    deleted_at: Schema.NullOr(Schema.Int),
  }),
);

/** The pages that some menus lead to, for staff. Without one that is gone for good. */
const readForStaff = Effect.fnUntraced(function* (wanted: readonly EntryName[]) {
  const { sql } = yield* Database;
  const [first] = (yield* Call).release.definition.languages;
  const collections = yield* (yield* Collections).forStaff;
  const clock = yield* readersClock;
  const pageOf = yield* readPages(wanted);
  const groups = Map.groupBy(wanted, ({ collection }) => collection);
  const pages = yield* Effect.forEach(groups, ([name, these]) =>
    Effect.gen(function* () {
      const collection = collections.get(name);
      if (collection?.definition.path === undefined) return [];
      const { definition } = collection;
      const drafts = draftsOf(collection, first, "all");
      const rows = yield* readRows(
        sql.unsafe(
          `SELECT e.id, e.deleted_at, ${titleColumn(collections, drafts, "e", first)} AS title
          FROM ${drafts.source} e WHERE e.id IN (SELECT value FROM json_each(?))`,
          [JSON.stringify(these.map(({ id }) => id))],
        ),
      );
      const read = titleReader(collections, collection, clock);
      const isSingle = definition.made === "single";
      // Nobody has written anything on it yet, and it is a page of the site all the same.
      const all = isSingle && !rows.length ? [{ id: name, title: null, deleted_at: null }] : rows;
      return all.map(({ id, title, deleted_at }) => {
        const { published, titles } = pageOf({ collection: name, id });
        return {
          collection: name,
          id,
          title: isSingle ? labelOf(name, definition) : read(title),
          titles,
          paths: Object.fromEntries(
            published.map((address) => [address[0], pathOf(collection, address)]),
          ),
          isDeleted: deleted_at !== null,
        };
      });
    }),
  );
  return pages.flat();
});

/** Without what leads to a page that is gone for good. What is below it goes along. */
function withoutGone(entries: readonly MenuEntry[], pages: readonly EntryName[]) {
  const there = new Set(pages.map(keyOf));
  const isThere = ({ to }: MenuLink) => !to || !("id" in to) || there.has(keyOf(to));
  return entries.filter(isThere).map((entry) => ({ ...entry, items: entry.items.filter(isThere) }));
}

export const listMenus = Effect.fn("menus.list")(function* () {
  const menus = yield* readMenus;
  const pages = yield* readForStaff(menus.flatMap(({ entries }) => pagesIn(entries)));
  return {
    menus: menus.map((menu) => ({ ...menu, entries: withoutGone(menu.entries, pages) })),
    pages,
  };
});

/** Far more than fits on any page. */
const mostEntries = 200;
const longestLabel = 100;

const refuse = (says: Parameters<typeof staffRefusal>[1]) => staffRefusal("invalid", says);

/** What staff wrote, without empty texts. */
const cleaned = (texts: { readonly [language: string]: string }) =>
  Object.fromEntries(
    Object.entries(texts).flatMap(([language, text]) =>
      text.trim() ? [[language, text.trim()] as const] : [],
    ),
  );

const cleanLink = Effect.fnUntraced(function* (
  { id, label, to }: MenuLink,
  pages: readonly EntryName[],
) {
  const written = cleaned(label ?? {});
  const texts = Object.values(written);
  if (texts.some((text) => text.length > longestLabel))
    return yield* refuse(forStaff.said("menu.long", { most: longestLabel }));
  const link = { id, label: texts.length ? written : null };
  if (to && "id" in to) {
    if (pages.some((page) => keyOf(page) === keyOf(to))) return { ...link, to };
    return yield* refuse(forStaff.said("menu.noPage"));
  }
  if (!link.label) return yield* refuse(forStaff.said("menu.label"));
  if (!to) return { ...link, to };
  const address: { [language: string]: string } = {};
  for (const [language, one] of Object.entries(cleaned(to.address))) {
    const read = readLink(one);
    if (read === null) return yield* refuse(forStaff.said("menu.address"));
    address[language] = read;
  }
  if (!Object.keys(address).length) return yield* refuse(forStaff.said("menu.address"));
  return { ...link, to: { address } };
});

/** Stops if a colleague was faster. */
const checkRevision = Effect.fnUntraced(function* ({ name, revision }: StaffInput<"menus.reset">) {
  const { sql } = yield* Database;
  const older = yield* sql`SELECT 1
    WHERE ${revision} IS NOT (SELECT revision FROM pakshi_menus WHERE name = ${name})`;
  if (older.length) return yield* staffRefusal("condition", forStaff.said("menu.changed"));
});

const checkMenu = Effect.fnUntraced(function* (name: string) {
  const { menus = {} } = (yield* Call).release.definition;
  if (!Object.hasOwn(menus, name))
    return yield* staffRefusal("not_found", forStaff.said("menu.gone"));
});

export const saveMenu = Effect.fn("menus.save")(function* ({
  name,
  revision,
  entries,
}: StaffInput<"menus.save">) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  yield* checkMenu(name);
  if (entries.some(({ items }) => items.some((item) => item.items?.length)))
    return yield* refuse(forStaff.said("menu.deep"));
  if (entries.some(({ items }) => items.some(({ to }) => !to)))
    return yield* refuse(forStaff.said("menu.heading"));
  if (entries.length + entries.flatMap(({ items }) => items).length > mostEntries)
    return yield* refuse(forStaff.said("menu.many", { most: mostEntries }));
  const pages = yield* readForStaff(pagesIn(entries));
  const clean = yield* Effect.forEach(entries, (entry) =>
    Effect.all({
      link: cleanLink(entry, pages),
      items: Effect.forEach(entry.items, (item) => cleanLink(item, pages)),
    }).pipe(Effect.map(({ link, items }) => ({ ...link, items }))),
  );
  const next = crypto.randomUUID();
  const now = yield* Clock.currentTimeMillis;
  yield* transaction(
    Effect.andThen(
      checkRevision({ name, revision }),
      sql`INSERT INTO pakshi_menus (name, entries, revision, changed_at, changed_by)
        VALUES (${name}, ${writeEntries(clean)}, ${next}, ${now}, ${staff?.name ?? null})
        ON CONFLICT (name) DO UPDATE SET entries = excluded.entries, revision = excluded.revision,
          changed_at = excluded.changed_at, changed_by = excluded.changed_by`,
    ),
  );
  return { revision: next };
});

export const resetMenu = Effect.fn("menus.reset")(function* (input: StaffInput<"menus.reset">) {
  const { sql } = yield* Database;
  yield* checkMenu(input.name);
  yield* transaction(
    Effect.andThen(checkRevision(input), sql`DELETE FROM pakshi_menus WHERE name = ${input.name}`),
  );
  return null;
});

/** For the activity log, which shows what the menu had before and has now. */
export const menuThing: ReadThing<Database | Collections> = Effect.fnUntraced(function* ({ name }) {
  if (!Predicate.isString(name)) return null;
  const { menus, pages } = yield* listMenus();
  const menu = menus.find((one) => one.name === name);
  if (!menu) return null;
  const [first] = (yield* Call).release.definition.languages;
  /** As visitors read it, and not as somebody has drafted it. */
  const wordsOf = ({ label, to }: MenuLink) => {
    const page = to && "id" in to ? pages.find((one) => keyOf(one) === keyOf(to)) : undefined;
    return (
      writtenFor(label, first, first) ??
      page?.titles[first] ??
      textFor(label, first, first) ??
      page?.title ??
      ""
    );
  };
  const entries = menu.entries.map((entry) => {
    const below = entry.items.map(wordsOf);
    return below.length ? `${wordsOf(entry)} (${below.join(", ")})` : wordsOf(entry);
  });
  return {
    kind: "menu",
    id: name,
    name: menu.label,
    fields: { entries: { label: forStaff.said("log.menuEntries"), value: entries.join(", ") } },
    needs: "website.read",
  };
});
