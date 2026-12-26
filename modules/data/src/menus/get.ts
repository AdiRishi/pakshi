import { staffRefusal, Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { DataInput } from "../contract/index.ts";
import type { MenuEntry, MenuLink } from "../contract/staff/menus.ts";
import { readPages } from "../reading/page-names.ts";
import { pathOf } from "../reading/pages.ts";
import { chooseLanguage } from "../reading/scope.ts";
import { Collections } from "../schema/collections.ts";
import { forStaff } from "../texts/staff/index.ts";
import { readMenus, textFor, writtenFor } from "./stored.ts";

export const pagesIn = (entries: readonly MenuEntry[]) =>
  entries
    .flatMap((entry) => [entry, ...entry.items])
    .flatMap(({ to }) => (to && "id" in to ? [to] : []));

export const getMenu = Effect.fn("menus.get")(function* ({
  name,
  language: asked,
}: DataInput<"menus.get">) {
  const language = yield* chooseLanguage(asked);
  const [first] = (yield* Call).release.definition.languages;
  const menu = (yield* readMenus).find((one) => one.name === name);
  if (!menu) return yield* staffRefusal("not_found", forStaff.said("menu.gone"));
  const pageOf = yield* readPages(pagesIn(menu.entries));
  const collections = yield* (yield* Collections).all;

  /** `undefined` for a page that isn't online in this language, and for one that says nothing. */
  const show = ({ label, to }: MenuLink) => {
    if (to && "id" in to) {
      const collection = collections.get(to.collection);
      const { published, titles, label: name } = pageOf(to);
      const address = published.find(([one]) => one === language);
      if (!collection || !address) return undefined;
      const own = writtenFor(label, language, first);
      return {
        label: own ?? titles[language] ?? textFor(label, language, first) ?? name,
        url: { $path: pathOf(collection, address) },
      };
    }
    const own = textFor(label, language, first);
    if (own === undefined) return undefined;
    if (!to) return { label: own, url: null };
    const address = textFor(to.address, language, first)?.replaceAll("$language", language);
    return address === undefined ? undefined : { label: own, url: { $path: address } };
  };
  return menu.entries.flatMap((entry) => {
    const shown = show(entry);
    if (!shown) return [];
    const items = entry.items.flatMap((item) => {
      const one = show(item);
      return one?.url ? [{ label: one.label, url: one.url }] : [];
    });
    return shown.url || items.length ? [{ ...shown, items }] : [];
  });
});
