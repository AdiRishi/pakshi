import { Openings, Purchases } from "@pakshi/access-service";
import { Customers } from "@pakshi/customer-service";
import { Media } from "@pakshi/media-service";
import { Orders } from "@pakshi/order-service";
import { Payments, QuoteSource } from "@pakshi/payment-service";
import {
  Caller,
  Database,
  decodeQuery,
  defineModule,
  group,
  InvalidRelease,
  operation,
  screen,
  Site,
  staffOperation,
  staffRequest,
  type InvocationServices,
} from "@pakshi/runtime";
import {
  AdjustGiftCard,
  AdjustStock,
  Arrange,
  BalanceChange,
  Cart,
  CartQuery,
  Catalogue,
  CatalogueQuery,
  ClaimCart,
  DeleteCategory,
  DiscountProposal,
  Forbidden,
  GiftQuery,
  IssueGiftCard,
  Overview,
  Prepare,
  PrepareResult,
  SaveCart,
  SaveCategory,
  SaveDiscount,
  SavePrice,
  SaveProduct,
  SaveResult,
  SaveShipping,
  SaveTax,
  SaveVariant,
  SaveVariantResult,
  StockQuery,
} from "@repo/commerce-contract";
import { ExportView } from "@repo/studio-contract";
import { Effect, Layer, Option, Schema } from "effect";

import { soldAccess } from "./access.js";
import { cartOperations } from "./carts.js";
import { catalogue } from "./catalogue.js";
import { exported, exportShop } from "./export.js";
import { mediaUses } from "./images.js";
import { priceListPages } from "./price-list-pages.js";
import type { Belongs } from "./price-lists.js";
import type { DiscountFor } from "./pricing.js";
import { purchaseOperations } from "./purchases.js";
import { reversalOperations } from "./reversals.js";
import { staffOperations } from "./staff.js";
import { migrations } from "./tables.js";

const strict = { onExcessProperty: "error" } as const;
const decodeCatalogue = Schema.decodeUnknownOption(CatalogueQuery, strict);
const decodeCart = Schema.decodeUnknownOption(CartQuery, strict);
const decodeSave = Schema.decodeUnknownOption(SaveCart, strict);
const decodeClaim = Schema.decodeUnknownOption(ClaimCart, strict);
const decodePrepare = Schema.decodeUnknownOption(Prepare, strict);
const decodeExport = decodeQuery(ExportView);
const decodeProposal = Schema.decodeUnknownEffect(DiscountProposal, strict);

const forbidden = { status: "forbidden" } as const;
const invalid = { status: "invalid" } as const;
const Saved = Schema.Union([SaveResult, Forbidden]);

const saved = Effect.fnUntraced(function* <R>(result: Effect.Effect<SaveResult, Error, R>) {
  const { status } = yield* result;
  if (status !== "saved") return yield* Effect.fail(new Error(status));
});

const shopper = Effect.gen(function* () {
  const caller = yield* Caller;
  const user = yield* caller.user;
  const guest = yield* caller.guest;
  const buyer = user ? "user:" + user.id : guest && "guest:" + guest;
  return { user, guest, buyer };
});

/** What staff save. The answer says if someone else was first. */
const save = <Input, Sent extends Schema.Json>(
  input: Schema.Codec<Input, Sent>,
  run: (input: Input) => Effect.Effect<SaveResult, Error, InvocationServices>,
) => staffOperation({ permission: "manage", input, output: SaveResult, run });

export default defineModule({
  name: "commerce",
  options: Schema.Struct({
    /** The groups that a price list can be for: what its members can open in Access, and its name. */
    groups: Schema.optionalKey(Schema.Record(Schema.NonEmptyString, Schema.NonEmptyString)),
  }),
  needs: [Payments, Orders],
  provides: [QuoteSource("commerce")],
  migrations,
  permissions: {
    manage: {
      label: { en: "Manage the store", fr: "Gérer la boutique" },
      help: {
        en: "Edit products, stock, prices, taxes, shipping, discounts and gift cards.",
        fr: "Modifier les produits, les stocks, les prix, les taxes, la livraison, les remises et les cartes cadeaux.",
      },
      includes: ["media.browse"],
    },
  },
  layer: () =>
    Layer.effect(
      QuoteSource("commerce"),
      Effect.gen(function* () {
        const database = yield* Database;
        const { restock, refundGift } = reversalOperations(database, yield* Payments);
        return {
          ...purchaseOperations(database),
          refundGift: (input) => saved(refundGift(input)),
          restock: ({ lines: [first, ...others], ...input }) =>
            first ? saved(restock({ ...input, lines: [first, ...others] })) : Effect.void,
        };
      }),
    ),
  make: Effect.fnUntraced(function* ({ groups = {} }) {
    const database = yield* Database;
    const site = yield* Site;
    const customers = Option.getOrNull(yield* Effect.serviceOption(Customers));
    const purchases = Option.getOrNull(yield* Effect.serviceOption(Purchases));
    const sellsAccess = purchases !== null;
    purchases?.names(soldAccess(database));
    const openings = Option.getOrNull(yield* Effect.serviceOption(Openings));
    const named = Object.entries(groups).map(([resource, title]) => ({ resource, title }));
    if (named.length && !openings)
      return yield* new InvalidRelease({
        message:
          "commerce({ groups }) needs Access, which knows who belongs to a group. Add access() to modules in pakshi.config.ts.",
      });
    purchases?.names(Effect.succeed(named));
    const belongs =
      (customer: Effect.Effect<string | null, Error>): Belongs =>
      (wanted) =>
        Effect.flatMap(customer, (customerId) =>
          customerId && openings ? openings.open(customerId, wanted) : Effect.succeed(new Set()),
        );

    const discountFor: DiscountFor = (input) => {
      const hook = "hook:discount." + input.variantId;
      return site.handles(hook)
        ? Effect.flatMap(site.call(hook, input), decodeProposal)
        : Effect.succeed(null);
    };
    const { cart, saveCart, claimCart, prepare, forget } = cartOperations(database, discountFor);
    const media = Option.getOrUndefined(yield* Effect.serviceOption(Media));
    media?.uses(mediaUses(database));
    const staff = staffOperations(database, yield* Payments, media);

    const download = (file: (typeof exported)[keyof typeof exported]) =>
      staffRequest({
        permission: "manage",
        run: Effect.fnUntraced(function* (request) {
          const view = yield* decodeExport(request);
          return yield* exportShop(file(yield* staff.overview()), view);
        }),
      });

    return {
      studio: [
        group("store", { label: { en: "Store", fr: "Boutique" }, icon: "store" }, [
          screen("/store/products", {
            label: { en: "Products", fr: "Produits" },
            permission: "manage",
          }),
          screen("/store/categories", {
            label: { en: "Categories", fr: "Catégories" },
            permission: "manage",
          }),
          screen("/store/stock", { label: "Stock", permission: "manage" }),
          screen("/store/regions", {
            label: { en: "Regions and delivery", fr: "Régions et livraison" },
            permission: "manage",
          }),
          ...priceListPages(database, groups),
          screen("/store/discounts", {
            label: { en: "Discount codes", fr: "Codes de réduction" },
            permission: "manage",
          }),
          screen("/store/gift-cards", {
            label: { en: "Gift cards", fr: "Cartes cadeaux" },
            permission: "manage",
          }),
        ]),
      ],
      site: {
        catalogue: operation(
          Schema.Json,
          Schema.NullOr(Catalogue),
          Effect.fnUntraced(function* (input) {
            const query = decodeCatalogue(input);
            if (Option.isNone(query)) return null;
            const { user: signedIn } = yield* Caller;
            const customer = Effect.flatMap(signedIn, (user) =>
              user && customers ? customers.lookup(user.id) : Effect.succeed(null),
            );
            return yield* catalogue(database, media, query.value, belongs(customer));
          }),
        ),
        cart: operation(
          Schema.Json,
          Schema.NullOr(Cart),
          Effect.fnUntraced(function* (input) {
            const query = decodeCart(input);
            const { buyer } = yield* shopper;
            return buyer && Option.isSome(query) ? yield* cart({ ...query.value, buyer }) : null;
          }),
        ),
        saveCart: operation(
          Schema.Json,
          Saved,
          Effect.fnUntraced(function* (input) {
            const { buyer } = yield* shopper;
            if (!buyer) return forbidden;
            const edit = decodeSave(input);
            return Option.isNone(edit) ? invalid : yield* saveCart({ ...edit.value, buyer });
          }),
        ),
        /** Moves a guest's cart to the account they have signed in with. */
        claimCart: operation(
          Schema.Json,
          Saved,
          Effect.fnUntraced(function* (input) {
            const { user, guest } = yield* shopper;
            if (!user || !guest) return forbidden;
            const claim = decodeClaim(input);
            if (Option.isNone(claim)) return invalid;
            const buyers = { buyer: "user:" + user.id, guest: "guest:" + guest };
            return yield* claimCart({ ...claim.value, ...buyers });
          }),
        ),
        prepare: operation(
          Schema.Json,
          Schema.Union([PrepareResult, Forbidden]),
          Effect.fnUntraced(function* (input) {
            const { user, buyer } = yield* shopper;
            if (!buyer) return forbidden;
            const request = decodePrepare(input);
            if (Option.isNone(request)) return { status: "blocked", reason: "invalid" } as const;
            const customerId = user && customers ? yield* customers.resolve(user.id) : null;
            const recipientId = sellsAccess ? customerId : null;
            return yield* prepare({
              ...request.value,
              buyer,
              customerId,
              recipientId,
              user,
              belongs: belongs(Effect.succeed(customerId)),
            });
          }),
        ),
      },
      schedules: [
        {
          name: "delete-old-baskets",
          cron: "0 3 * * *",
          timeZone: "UTC",
          runInPreviews: true,
          run: () => forget,
        },
      ],
      staffHttp: {
        "products.export": download(exported.products),
        "giftCards.export": download(exported.giftCards),
        "discounts.export": download(exported.discounts),
      },
      staff: {
        overview: staffOperation({
          permission: "manage",
          input: Schema.Null,
          output: Overview,
          run: staff.overview,
        }),
        arrange: staffOperation({
          permission: "manage",
          input: Arrange,
          output: Schema.Null,
          run: staff.arrange,
        }),
        saveCategory: save(SaveCategory, staff.saveCategory),
        deleteCategory: save(DeleteCategory, staff.deleteCategory),
        saveProduct: save(SaveProduct, staff.saveProduct),
        saveVariant: staffOperation({
          permission: "manage",
          input: SaveVariant,
          output: SaveVariantResult,
          run: staff.saveVariant,
        }),
        savePrice: save(SavePrice, staff.savePrice),
        saveTax: save(SaveTax, staff.saveTax),
        saveShipping: save(SaveShipping, staff.saveShipping),
        saveDiscount: save(SaveDiscount, staff.saveDiscount),
        adjustStock: save(AdjustStock, staff.adjustStock),
        issueGiftCard: save(IssueGiftCard, staff.issueGiftCard),
        adjustGiftCard: save(AdjustGiftCard, staff.adjustGiftCard),
        stockChanges: staffOperation({
          permission: "manage",
          input: StockQuery,
          output: Schema.Array(BalanceChange),
          run: staff.stockChanges,
        }),
        giftChanges: staffOperation({
          permission: "manage",
          input: GiftQuery,
          output: Schema.Array(BalanceChange),
          run: staff.giftChanges,
        }),
      },
    };
  }),
});
