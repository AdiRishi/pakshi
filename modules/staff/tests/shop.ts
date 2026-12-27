import { staffTexts } from "@repo/definition/texts";
import { contract, operation } from "@repo/module/contract";
import { Call, Database, defineModule, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const nothing = { says: "Does nothing.", input: {}, output: Schema.Void } as const;
const Price = Schema.Struct({ $money: Schema.Tuple([Schema.Int, Schema.String]) });

/** Another module, with one operation for each kind of need. */
const shop = contract("shop", {
  operations: {
    pack: operation({ ...nothing, who: { staff: { can: "orders.fulfil" } } }),
    refund: operation({ ...nothing, who: { staff: { can: "payments.refund" } } }),
    count: operation({
      says: "Saves a number for each thing, one after the other.",
      input: { numbers: Schema.Array(Schema.Int) },
      output: Schema.Void,
      who: { staff: { can: "stock.edit" } },
      // Only work that waits saves in steps. Anything else is one transaction, and saves all or nothing.
      waits: true,
    }),
    publish: operation({ ...nothing, who: { staff: { can: "website.publish" } } }),
    write: operation({
      ...nothing,
      input: { collection: Schema.String },
      who: { staff: { can: { collection: "edit" } } },
    }),
    open_order: operation({
      says: "One order.",
      input: {},
      output: Schema.Struct({ buyer: Schema.String, lines: Schema.Array(Price) }),
      who: { staff: { can: "orders.read" } },
      reads: true,
    }),
    add_photo: operation({
      says: "Keeps a photo.",
      input: { photo: Schema.Struct({ $file: Schema.Int }) },
      output: Schema.Struct({
        photo: Schema.String,
        bytes: Schema.Int,
        by: Schema.String,
        actor: Schema.String,
      }),
      who: { staff: { can: "any staff" } },
    }),
  },
});

const did = {
  "did.shop.add_photo": "Added a photo",
  "did.shop.count": "Counted",
  "did.shop.pack": "Packed",
  "did.shop.refund": "Gave money back",
  "did.shop.publish": "Published a walk",
  "did.shop.write": "Wrote",
};
staffTexts("shop.staff", { en: did, fr: did });

const done = () => Effect.void;
export const shopModule = defineModule(shop, {
  migrations: [["CREATE TABLE shop_counts (number INTEGER NOT NULL)"]],
  handlers: {
    pack: done,
    refund: done,
    count: Effect.fnUntraced(function* ({ numbers }) {
      const { sql, batch } = yield* Database;
      for (const number of numbers) {
        if (number < 0) return yield* staffRefusal("invalid", "Less than none.");
        yield* batch([sql`INSERT INTO shop_counts ${sql.insert({ number })}`]);
      }
    }),
    write: done,
    publish: done,
    open_order: () =>
      Effect.succeed({ buyer: "Asha", lines: [{ $money: [1250, "GBP"] }] as const }),
    add_photo: Effect.fnUntraced(function* ({ photo }) {
      const { files, staff, actor } = yield* Call;
      const file = files[photo.$file];
      return { photo: file?.name ?? "", bytes: file?.size ?? 0, actor, by: staff?.name ?? "" };
    }),
  },
});
