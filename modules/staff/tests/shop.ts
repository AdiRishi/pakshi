import { contract, operation } from "@repo/module/contract";
import { Call, defineModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const nothing = { says: "Does nothing.", input: {}, output: Schema.Void } as const;
const Price = Schema.Struct({ $money: Schema.Tuple([Schema.Int, Schema.String]) });

/** Another module, with one operation for each kind of need. */
const shop = contract("shop", {
  operations: {
    pack: operation({ ...nothing, who: { staff: { can: "orders.fulfil" } } }),
    refund: operation({ ...nothing, who: { staff: { can: "payments.refund" } } }),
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
    }),
    add_photo: operation({
      says: "Keeps a photo.",
      input: { photo: Schema.Struct({ $file: Schema.Int }) },
      output: Schema.Struct({ photo: Schema.String, by: Schema.String }),
      who: { staff: { can: "any staff" } },
    }),
  },
});

const done = () => Effect.void;
export const shopModule = defineModule(shop, {
  migrations: [],
  handlers: {
    pack: done,
    refund: done,
    write: done,
    open_order: () =>
      Effect.succeed({ buyer: "Asha", lines: [{ $money: [1250, "GBP"] }] as const }),
    add_photo: Effect.fnUntraced(function* ({ photo }) {
      const { files, staff } = yield* Call;
      return { photo: files[photo.$file]?.name ?? "", by: staff?.name ?? "" };
    }),
  },
});
