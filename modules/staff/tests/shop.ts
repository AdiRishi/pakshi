import { call, calls } from "@repo/module/contract";
import { Call, type Module } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const nothing = { input: {}, output: Schema.Null };

/** Another module, with one call for each area. */
const ShopCalls = calls(
  call("shop.write_page", { ...nothing, staff: { area: "content" } }),
  call("shop.pack_order", { ...nothing, staff: { area: "records" } }),
  call("shop.see_payments", { ...nothing, staff: { area: "money" } }),
  call("shop.refund", { ...nothing, staff: { area: "money", secondStep: true } }),
  call("shop.choose_currency", { ...nothing, staff: { area: "settings" } }),
  call("shop.add_photo", {
    input: { photo: Schema.Struct({ $file: Schema.Int }) },
    output: Schema.Struct({ photo: Schema.String, by: Schema.String }),
    staff: { area: "content" },
  }),
);

export const shopModule: Module = { id: "shop", migrations: [], staff: ShopCalls };

const done = () => Effect.succeed(null);
export const shopLayer = ShopCalls.toLayer({
  "shop.write_page": done,
  "shop.pack_order": done,
  "shop.see_payments": done,
  "shop.refund": done,
  "shop.choose_currency": done,
  "shop.add_photo": Effect.fnUntraced(function* ({ photo }) {
    const { files, staff } = yield* Call;
    return { photo: files[photo.$file]?.name ?? "", by: staff?.name ?? "" };
  }),
});
