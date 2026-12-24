import { Purchases } from "@pakshi/access-service";
import { Customers } from "@pakshi/customer-service";
import media from "@pakshi/media-runtime";
import { Orders } from "@pakshi/order-service";
import {
  Payments,
  QuoteSource,
  type QuoteClaim,
  type QuoteKey,
  type QuotePayment,
  type QuoteRestock,
} from "@pakshi/payment-service";
import {
  Caller,
  defineModule,
  operation,
  type Invocation,
  type Json,
  type JsonObject,
  type Statement,
} from "@pakshi/runtime";
import type * as Commerce from "@repo/commerce-contract";
import type { ModuleOperations } from "@repo/commerce-contract/operations";
import type { MediaDeleted, MediaStarted, MediaUploaded } from "@repo/media-contract";
import { auth, openModules, shared } from "@repo/module-fixture";
import { openDatabase } from "@repo/runtime-context";
import { env } from "cloudflare:workers";
import { sql, type SQL } from "drizzle-orm";
import { Effect, Layer, Option, Schema } from "effect";
import { beforeEach } from "vitest";

import module from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
      IMAGES: ImagesBinding;
    }
  }
}

export const database = openDatabase(env.DB);

/** What visitors keep in their browsers during a test. */
let browser = shared();
beforeEach(() => {
  browser = shared();
});

const none = Schema.Struct({});
type Ask = (source: QuoteSource) => Effect.Effect<void, Error, Invocation>;

/** Calls Commerce as Payments does, and tells a test who the Runtime thinks a visitor is. */
function openPayments() {
  const waiting = new Map<string, Ask>();
  const payments = defineModule({
    name: "payments",
    options: none,
    provides: [Payments],
    layer: () =>
      Layer.succeed(Payments, {
        sales: () => Effect.succeed(new Map()),
        stocked: Effect.succeed(database.db.run(sql`SELECT 1`)),
      }),
    make: Effect.fnUntraced(function* () {
      const source = Option.getOrThrow(yield* Effect.serviceOption(QuoteSource("commerce")));
      return {
        site: {
          ask: operation(Schema.String, Schema.Null, (id) =>
            Effect.as(waiting.get(id)?.(source) ?? Effect.void, null),
          ),
          guest: operation(Schema.Null, Schema.NullOr(Schema.String), () =>
            Effect.flatMap(Caller, ({ guest }) => guest),
          ),
        },
      };
    }),
  });
  const later = (ask: Ask) => {
    const id = crypto.randomUUID();
    waiting.set(id, ask);
    return id;
  };
  return { payments, later };
}

const orders = defineModule({
  name: "orders",
  options: none,
  provides: [Orders],
  layer: () =>
    Layer.succeed(Orders, {
      fulfil: () => Effect.die("Nothing is delivered here."),
      refund: () => Effect.die("Nothing is delivered here."),
    }),
  make: () => Effect.succeed({}),
});
const access = defineModule({
  name: "access",
  options: none,
  provides: [Purchases],
  layer: () =>
    Layer.succeed(Purchases, {
      names: () => {},
      fulfil: () => Effect.die("Nothing is delivered here."),
      refund: () => Effect.die("Nothing is delivered here."),
    }),
  make: () => Effect.succeed({}),
});

/** Each account's customer is the one that the test names. */
const customers = (customerId: string) =>
  defineModule({
    name: "customers",
    options: none,
    provides: [Customers],
    layer: () =>
      Layer.succeed(Customers, {
        resolve: () => Effect.succeed(customerId),
        lookup: () => Effect.succeed(customerId),
        find: () => Effect.succeed([]),
        behind: (accounts) => accounts,
      }),
    make: () => Effect.succeed({}),
  });

export type Discounts = Readonly<
  Record<
    string,
    (
      input: Commerce.DiscountInput,
    ) => Commerce.DiscountProposal | Promise<Commerce.DiscountProposal>
  >
>;

/** Who the buyer is in the shop. `recipientId` is on a site that also sells access. */
interface Identity {
  readonly customerId?: string;
  readonly recipientId?: string;
}

const open = Effect.fnUntraced(function* (
  discounts: Discounts,
  { customerId, recipientId }: Identity,
  library: boolean,
) {
  const { payments, later } = openPayments();
  const customer = customerId ?? recipientId;
  const site = yield* openModules(
    { db: env.DB, files: env.FILES, limiter: env.LIMITER, images: env.IMAGES },
    {
      modules: [
        auth,
        payments,
        orders,
        module,
        ...(customer === undefined ? [] : [customers(customer)]),
        ...(recipientId === undefined ? [] : [access]),
        ...(library ? [media] : []),
      ],
      handlers: Object.fromEntries(
        Object.entries(discounts).map(([variantId, run]) => [
          "hook:discount." + variantId,
          // SAFETY: Commerce asks for a discount in this form.
          async (input: Json) => run(input as Commerce.DiscountInput),
        ]),
      ),
    },
    browser,
  );
  return { ...site, later };
});

// oxlint-disable-next-line anti-slop/no-object-parameters -- As the SDK's own `Connection` does.
const json = (value: Json | object): Json => JSON.parse(JSON.stringify(value));
type InputOf<Operation> = Operation extends { input?: (input: infer Value) => void }
  ? Value
  : never;
type OutputOf<Operation> = Operation extends { output?: infer Value }
  ? Exclude<Value, undefined>
  : never;

interface CartKey {
  readonly buyer: string;
  readonly cartId: string;
}

/** A shop as its visitors, staff and Payments use it. Every shop of a test shares one database. */
export function commerce(discounts: Discounts = {}, { library = false } = {}) {
  const as = (identity: Identity = {}) => open(discounts, identity, library);
  const visit = Effect.fnUntraced(function* <Result>(
    operationName: string,
    { buyer, ...input }: { readonly buyer: string },
    identity?: Identity,
  ) {
    const { call } = yield* as(identity);
    return yield* call<Result>("commerce", operationName, buyer, json(input));
  });
  const staff =
    <Name extends keyof ModuleOperations>(name: Name) =>
    (input: InputOf<ModuleOperations[Name]>) =>
      Effect.flatMap(as(), (site) =>
        site.staff<OutputOf<ModuleOperations[Name]>>("commerce", name, input && json(input)),
      );

  /** The Runtime knows a guest by the ID in their credential, not by the test's name for them. */
  const known = Effect.fnUntraced(function* (buyer: string) {
    if (!buyer.startsWith("guest:")) return buyer;
    const { call } = yield* as();
    return "guest:" + (yield* call<string>("payments", "guest", buyer, null));
  });
  const ask = Effect.fnUntraced(function* <A>(
    run: (source: QuoteSource) => Effect.Effect<A, Error, Invocation>,
  ) {
    const { call, later } = yield* as();
    const answers: A[] = [];
    const id = later((source) =>
      Effect.map(run(source), (answer) => {
        answers.push(answer);
      }),
    );
    yield* call<null>("payments", "ask", "guest:payments", id);
    const [answer] = answers;
    if (answer === undefined) throw new Error("Commerce was not asked.");
    return answer;
  });
  /** A change that fails says why with one of the statuses of a save. */
  const change = (run: (source: QuoteSource) => Effect.Effect<void, Error, Invocation>) =>
    ask((source) => Effect.as(run(source), { status: "saved" })).pipe(
      Effect.catch((error) => Effect.succeed({ status: error.message })),
    );
  const review = Effect.fnUntraced(function* ({ buyer, quoteId }: QuoteKey) {
    const key = { quoteId, buyer: yield* known(buyer) };
    return yield* ask((source) => source.review(key));
  });

  /** Puts an image in the library as staff do. */
  const upload = Effect.fnUntraced(function* (alt: string) {
    const { staff: member, release, during } = yield* as();
    const bytes = Uint8Array.fromBase64(png);
    const details = { name: "map.png", type: "image/png", bytes: bytes.length, folder: "", alt };
    const started = yield* member<MediaStarted>("media", "start", { ...details, private: false });
    const part = release.findStaffOperation("/api/media/part")?.raw;
    if (started.status === "refused" || !part) throw new Error("The upload was refused.");
    const url = `https://staff.walks.example/?id=${started.id}&part=1`;
    const priya = { id: "priya", email: null, owner: false, permissions: [] };
    const answer = yield* during((context) =>
      release.runStaff(part(new Request(url, { method: "PUT", body: bytes })), {
        ...context,
        staff: priya,
      }),
    );
    const { tag } = yield* Effect.promise(() => answer.json<{ tag: string }>());
    const done = yield* member<MediaUploaded>("media", "finish", { id: started.id, parts: [tag] });
    if (done.status === "refused") throw new Error(done.reason);
    return done.file;
  });

  return {
    upload,
    /** What a visitor's browser gets for an image. */
    shows: Effect.fnUntraced(function* (id: string) {
      const { release, during } = yield* as();
      const request = new Request(`https://runtime/public/${id}/small`);
      return (yield* during((context) => release.request("media", request, context))).ok;
    }),
    deleteImage: ({ id, version }: { readonly id: string; readonly version: string }) =>
      Effect.flatMap(as(), (site) => site.staff<MediaDeleted>("media", "delete", { id, version })),
    site: {
      catalogue: (query: Commerce.CatalogueQuery) =>
        visit<Commerce.Catalogue | null>("catalogue", { buyer: "guest:reader", ...query }),
      cart: (key: CartKey) => visit<Commerce.Cart | null>("cart", key),
      saveCart: (edit: CartKey & Commerce.SaveCart) => visit<Commerce.SaveResult>("saveCart", edit),
      /** The visitor has just signed in, so they still have their guest credential. */
      claimCart: Effect.fnUntraced(function* ({
        buyer,
        guest,
        ...input
      }: Commerce.ClaimCart & { readonly buyer: string; readonly guest: string }) {
        yield* known(guest);
        const { release, during } = yield* as();
        const credentials = {
          cookie: buyer.slice("user:".length),
          guest: browser.guests.get(guest.slice("guest:".length)),
        };
        const call = {
          module: "commerce",
          operation: "claimCart",
          input: json(input),
          credentials,
        };
        // SAFETY: The module encodes its answer with this type's schema.
        return (yield* during((context) => release.invoke(call, context))) as Commerce.SaveResult;
      }),
      prepare: ({ customerId, recipientId, ...request }: CartKey & Commerce.Prepare & Identity) =>
        visit<Commerce.PrepareResult>("prepare", request, {
          ...(customerId !== undefined && { customerId }),
          ...(recipientId !== undefined && { recipientId }),
        }),
    },
    staff: {
      overview: () => staff("overview")(null),
      arrange: staff("arrange"),
      saveCategory: staff("saveCategory"),
      deleteCategory: staff("deleteCategory"),
      saveProduct: staff("saveProduct"),
      saveVariant: staff("saveVariant"),
      savePrice: staff("savePrice"),
      saveTax: staff("saveTax"),
      saveShipping: staff("saveShipping"),
      saveDiscount: staff("saveDiscount"),
      adjustStock: staff("adjustStock"),
      issueGiftCard: staff("issueGiftCard"),
      adjustGiftCard: staff("adjustGiftCard"),
      stockChanges: staff("stockChanges"),
      giftChanges: staff("giftChanges"),
    },
    download: (file: string) =>
      Effect.flatMap(as(), (site) =>
        site.download("commerce", file, { language: "en", timeZone: "UTC" }),
      ),
    /** Saves a row on one of Studio's pages, as its form does. */
    add: (page: "price-lists" | "list-prices", key: string, values: Record<string, Json>) =>
      Effect.flatMap(as(), (site) =>
        site.staff<{ readonly status: string }>("commerce", page + ".create", { key, values }),
      ),
    change: (
      operation: "price-lists.update" | "price-lists.delete",
      input: { readonly id: string; readonly version: string; readonly changes?: JsonObject },
    ) =>
      Effect.flatMap(as(), (site) =>
        site.staff<{ readonly status: string }>("commerce", operation, input),
      ),
    rows: (page: "price-lists" | "list-prices") =>
      Effect.flatMap(as(), (site) =>
        site.staff<{
          readonly items: readonly { readonly id: string; readonly version: string }[];
        }>("commerce", page + ".list", {}),
      ),
    review,
    deleteOldBaskets: () =>
      Effect.flatMap(as(), (site) => site.runSchedule("commerce", "delete-old-baskets")),
    accept: Effect.fnUntraced(function* (
      claim: QuoteKey & Identity,
      open: (held: SQL) => readonly Statement[] = () => [],
    ) {
      const { recipientId = null, customerId = recipientId, quoteId } = claim;
      const input: QuoteClaim = {
        quoteId,
        recipientId,
        customerId,
        buyer: yield* known(claim.buyer),
      };
      const { status } = yield* ask((source) => source.accept(input, open));
      if (status !== "accepted") return { status };
      const quote = (yield* review(claim))?.terms;
      if (!quote) throw new Error("The accepted quote is missing.");
      return { status, quote };
    }),
    settle: Effect.fnUntraced(function* (payment: QuotePayment, options = { reclaim: true }) {
      const input = { ...payment, buyer: yield* known(payment.buyer) };
      return yield* ask((source) => source.settle(input, options));
    }),
    release: Effect.fnUntraced(function* ({ buyer, quoteId }: QuoteKey, closed: SQL) {
      const key = { quoteId, buyer: yield* known(buyer) };
      return yield* ask((source) => source.release(key, closed));
    }),
    forget: Effect.fnUntraced(function* ({ buyer, quoteId }: QuoteKey) {
      const key = { quoteId, buyer: yield* known(buyer) };
      const [first, ...others] = yield* ask((source) => Effect.succeed(source.forget(key, sql`1`)));
      if (first) yield* database.batch([first, ...others]);
    }),
    restock: (input: QuoteRestock) => change((source) => source.restock(input)),
    refundGift: (input: Parameters<QuoteSource["refundGift"]>[0]) =>
      change((source) => source.refundGift(input)),
  };
}
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

export type Shop = ReturnType<typeof commerce>;

export const uk = { market: "uk", currency: "GBP" };
export const create = (idempotencyKey: string) => ({ revision: null, idempotencyKey });
export const product = {
  ...create("map"),
  id: "map",
  title: "Harbour map",
  description: "A trail map",
  categories: [],
  images: [],
  active: true,
};
export const variant = {
  ...create("folded"),
  id: "folded",
  productId: product.id,
  title: "Folded",
  fulfilment: { kind: "physical" },
  taxClass: "standard",
  active: true,
} satisfies Commerce.SaveVariant;
export const price = {
  ...create("price-map"),
  ...uk,
  variantId: variant.id,
  amount: 500,
  active: true,
};
export const tax = {
  ...create("uk-tax"),
  ...uk,
  country: "GB",
  mode: "exclusive",
  rates: { standard: 0 },
  taxShipping: false,
} satisfies Commerce.SaveTax;
const collection = {
  ...create("pickup"),
  ...uk,
  id: "pickup",
  label: "Collect at the clock tower",
  kind: "collection",
  active: true,
  amount: 0,
} satisfies Commerce.SaveShipping;
export const stock = {
  ...create("delivery"),
  variantId: variant.id,
  delta: 5,
  reason: "Supplier delivery",
};
export const gift = {
  id: "card-1",
  idempotencyKey: "issue-1",
  code: "9fab7299a3414b7ba0106caf1ebfdd48",
  amount: 300,
  currency: "GBP",
};

export const saved = Effect.fnUntraced(function* (
  action: Effect.Effect<Commerce.SaveVariantResult, Error>,
) {
  const result = yield* action;
  if (result.status !== "saved") throw new Error(result.status);
  return result.revision;
});

export const setup = Effect.fnUntraced(function* (shop: Shop = commerce()) {
  const { staff } = shop;
  const productRevision = yield* saved(staff.saveProduct(product));
  yield* saved(staff.saveVariant(variant));
  const priceRevision = yield* saved(staff.savePrice(price));
  const stockRevision = yield* saved(staff.adjustStock(stock));
  const taxRevision = yield* saved(staff.saveTax(tax));
  yield* saved(staff.saveShipping(collection));
  return {
    ...shop,
    productRevision,
    priceRevision,
    stockRevision,
    taxRevision,
  };
});

export const owner = { buyer: "user:alex", cartId: "weekend" };
export const map = { variantId: variant.id, quantity: 1 };
export const audio = { variantId: "audio", quantity: 1 };
export const cart = {
  ...owner,
  ...create("save-cart"),
  ...uk,
  lines: [map],
  delivery: { methodId: collection.id },
};
export const address = {
  name: "Alex",
  line1: "17 Orchard Road",
  city: "London",
  postalCode: "E1 2AB",
  country: "GB",
};
export const contact = { name: "Asha Rao", email: "asha@walks.example" };
export const shipping = {
  ...collection,
  ...create("postage"),
  id: "postage",
  label: "First class",
  kind: "shipping",
  amount: 250,
} satisfies Commerce.SaveShipping;

export const withAudio = Effect.fnUntraced(function* (staff: Shop["staff"]) {
  yield* saved(
    staff.saveProduct({ ...product, ...create("walk"), id: "walk", title: "Harbour Loop" }),
  );
  yield* saved(
    staff.saveVariant({
      ...variant,
      ...create("audio"),
      id: audio.variantId,
      productId: "walk",
      title: "Audio",
      fulfilment: { kind: "access", resource: "harbour-loop" },
    }),
  );
  yield* saved(
    staff.savePrice({
      ...price,
      ...create("price-audio"),
      variantId: audio.variantId,
      amount: 800,
    }),
  );
});

export const ready = Effect.fnUntraced(function* (
  action: Effect.Effect<Commerce.PrepareResult, Error>,
) {
  const result = yield* action;
  if (result.status !== "ready") throw new Error(JSON.stringify(result));
  return result.quote;
});

export const accepted = Effect.fnUntraced(function* (shop: Shop, claim: QuoteKey) {
  const purchase = yield* shop.review(claim);
  return purchase?.state === "held" || purchase?.state === "paid" ? purchase.terms : null;
});

/** Closes a checkout and releases its holds in one batch, as Payments does. */
export const release = Effect.fnUntraced(function* (shop: Shop, claim: QuoteKey, closed = sql`1`) {
  const [first, ...others] = yield* shop.release(claim, closed);
  if (first) yield* database.batch([first, ...others]);
  return (yield* shop.review(claim))?.state === "released";
});
