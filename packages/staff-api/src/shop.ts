import type { makeCommerce } from "@pakshi/commerce-runtime";
import * as Commerce from "@repo/commerce-contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export interface ShopServices {
  readonly commerce?: Pick<ReturnType<typeof makeCommerce>, "staff"> | undefined;
}

const notFound = () => new Response("Not found", { status: 404 });

export const routeShop = Effect.fnUntraced(function* (
  request: Request,
  { commerce }: ShopServices,
) {
  const { pathname, search } = new URL(request.url);
  if (search) return new Response("Invalid request", { status: 400 });
  if (request.method === "GET" && pathname === "/commerce" && commerce) {
    return Response.json(yield* commerce.staff.overview());
  }
  if (request.method !== "POST") return notFound();

  const post = Effect.fnUntraced(function* <A, B, E>(
    schema: Schema.Codec<A>,
    run: (input: A) => Effect.Effect<B, E>,
  ) {
    const decode = Schema.decodeEffect(Schema.fromJsonString(schema), {
      onExcessProperty: "error",
    });
    const input = yield* decode(yield* Effect.promise(() => request.text()));
    return Response.json(yield* run(input));
  });

  if (commerce) {
    const { staff } = commerce;
    switch (pathname) {
      case "/commerce/save-product":
        return yield* post(Commerce.SaveProduct, staff.saveProduct);
      case "/commerce/save-variant":
        return yield* post(Commerce.SaveVariant, staff.saveVariant);
      case "/commerce/save-price":
        return yield* post(Commerce.SavePrice, staff.savePrice);
      case "/commerce/save-tax":
        return yield* post(Commerce.SaveTax, staff.saveTax);
      case "/commerce/save-shipping":
        return yield* post(Commerce.SaveShipping, staff.saveShipping);
      case "/commerce/save-discount":
        return yield* post(Commerce.SaveDiscount, staff.saveDiscount);
      case "/commerce/adjust-stock":
        return yield* post(Commerce.AdjustStock, staff.adjustStock);
      case "/commerce/issue-gift-card":
        return yield* post(Commerce.IssueGiftCard, staff.issueGiftCard);
      case "/commerce/adjust-gift-card":
        return yield* post(Commerce.AdjustGiftCard, staff.adjustGiftCard);
      case "/commerce/stock-changes":
        return yield* post(Commerce.StockQuery, staff.stockChanges);
      case "/commerce/gift-changes":
        return yield* post(Commerce.GiftQuery, staff.giftChanges);
    }
  }
  return notFound();
});
