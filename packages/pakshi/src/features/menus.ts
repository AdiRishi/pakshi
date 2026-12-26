import type { Problem } from "@repo/module/site";

import type { Language, SiteDefinition } from "../definition/site-definition.ts";
import { languageOf, type Scope } from "../scope.ts";
import type { LanguageArgs } from "./shop.ts";

export interface MenuLink {
  readonly label: string;
  /** A page of the site, or the address that staff gave. */
  readonly url: string;
}
export interface MenuItem {
  readonly label: string;
  /** `null` for a heading that only has `items`. */
  readonly url: string | null;
  readonly items: readonly MenuLink[];
}

export interface Menus<S extends SiteDefinition> {
  /**
   * What staff have put into this menu, in their order. A page that isn't online in this language is
   * left out, together with what is below it. The label is the title of the page, unless staff wrote
   * another one.
   */
  get<const Name extends (keyof S["menus"] & string) | (string & {})>(
    name: Name &
      (Name extends keyof S["menus"]
        ? unknown
        : Problem<`There is no menu "${Name}". Add it to menus in defineSite.`>),
    ...options: LanguageArgs<S, {}, Language<S>>
  ): Promise<readonly MenuItem[]>;
}

const all = new Intl.ListFormat("en", { type: "conjunction" });

export function menusClient(scope: Scope) {
  const names = Object.keys(scope.definition.menus ?? {});
  return {
    get: async (
      name: string,
      { language }: { readonly language?: string } = {},
    ): Promise<readonly MenuItem[]> => {
      if (!names.includes(name))
        throw new Error(
          `There is no menu "${name}". There ${names.length === 1 ? "is" : "are"} ${all.format(names)}.`,
        );
      return scope.ask("menus.get", { name, language: languageOf(scope, language) });
    },
  };
}
