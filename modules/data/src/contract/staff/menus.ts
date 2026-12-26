import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Time } from "./shared.ts";

/** One for each language of the site. The first one stands in for any that is missing. */
const Texts = Schema.Record(Schema.String, Schema.String);
const Page = Schema.Struct({ collection: Schema.String, id: Schema.String });

const link = {
  /** `crypto.randomUUID()` for a new one. */
  id: Schema.String,
  /** What staff wrote. `null` follows the title of the page. */
  label: Schema.NullOr(Texts),
  /** Where it leads: a page, or an address such as "/visit". `null` for a heading. */
  to: Schema.NullOr(Schema.Union([Page, Schema.Struct({ address: Texts })])),
};
const MenuLink = Schema.Struct(link);
export const MenuEntry = Schema.Struct({ ...link, items: Schema.Array(MenuLink) });
export type MenuLink = typeof MenuLink.Type;
export type MenuEntry = typeof MenuEntry.Type;

const Menu = Schema.Struct({
  /** Its name in the definition, such as "main". */
  name: Schema.String,
  label: Schema.String,
  entries: Schema.Array(MenuEntry),
  /** Whether the definition says what is in it before staff change it. */
  hasDefault: Schema.Boolean,
  /** `null` until staff change it, or after they went back to how the site has it. */
  changed: Schema.NullOr(
    Schema.Struct({ revision: Schema.String, at: Time, by: Schema.NullOr(Schema.String) }),
  ),
});

const seen = {
  name: Schema.String,
  /** From `changed`, or `null`. If a colleague was faster, it is refused as "condition". */
  revision: Schema.NullOr(Schema.String),
};

export const menus = contract("menus", {
  operations: {
    list: operation({
      says: "The menus of the website, with the pages that they lead to.",
      input: {},
      output: Schema.Struct({
        menus: Schema.Array(Menu),
        /** The pages that the menus lead to. One that is gone for good isn't in it, nor in a menu. */
        pages: Schema.Array(
          Schema.Struct({
            ...Page.fields,
            /** As staff know it. */
            title: Schema.String,
            /** What a menu calls it in each language in which it is online and has a title. */
            titles: Texts,
            /** Its address there. */
            paths: Texts,
            /** Staff can still bring it back. */
            isDeleted: Schema.Boolean,
          }),
        ),
      }),
      who: { staff: { can: "website.read" } },
      reads: true,
    }),
    save: operation({
      says: "Replaces what is in a menu. Visitors see it at once.",
      input: {
        ...seen,
        entries: Schema.Array(
          Schema.Struct({
            ...link,
            items: Schema.Array(
              Schema.Struct({ ...link, items: Schema.optionalKey(Schema.Array(Schema.Json)) }),
            ),
          }),
        ),
      },
      output: Schema.Struct({ revision: Schema.String }),
      who: { staff: { can: "website.publish" } },
      thing: "menu",
    }),
    reset: operation({
      says: "Goes back to what the site has in a menu.",
      input: seen,
      output: Schema.Null,
      who: { staff: { can: "website.publish" } },
      thing: "menu",
    }),
  },
});
