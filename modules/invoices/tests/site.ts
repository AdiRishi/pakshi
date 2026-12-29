import { type SiteDefinition, siteFormat } from "@repo/definition";
import { attentionModule } from "@repo/kernel";
import type { attention, jobs } from "@repo/kernel/contract";
import { contract, type InputOf, job, type OperationsOf } from "@repo/module/contract";
import {
  answerTo,
  ask,
  Bucket,
  Database,
  defineModule,
  doing,
  Jobs,
  Refusal,
  type Staff,
} from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { invoices, type IssuerForm } from "../src/contract/index.ts";
import { invoiceRoutes } from "../src/page/routes.ts";
import { invoicesModule, Printer, PrintFailed } from "../src/runtime.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

export const definition: SiteDefinition = {
  format: siteFormat,
  name: "Rangrez",
  timeZone: "Asia/Kolkata",
  languages: ["en-IN", "hi"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const bookkeeper: Staff = {
  id: "bela",
  name: "Bela",
  email: "bela@rangrez.example",
  permissions: ["payments.read", "settings.edit"],
  hasAuthenticator: false,
  passedSecondStep: false,
  language: "en",
};

export const seller = {
  legalName: "Rangrez Textiles Private Limited",
  legalForm: "",
  place: {
    line1: "14 Johari Bazar Road",
    line2: "",
    city: "Jaipur",
    region: "RJ",
    postcode: "302003",
    country: "IN",
  },
  taxNumberName: "GSTIN",
  taxNumber: "08AABCR1234M1Z5",
  otherNumbers: [],
  footer: "",
};

export const rangrez: IssuerForm = {
  ...seller,
  timeZone: "Asia/Kolkata",
  yearStarts: 4,
  invoiceFormat: "RJ/{year}/I",
  creditFormat: "RJ/{year}/C",
  width: 5,
  keepsFor: 8,
  isMain: true,
  collects: [
    {
      place: "IN",
      ratesOf: { country: "IN", region: "" },
      goodsUpTo: null,
      taxNumber: null,
    },
  ],
};

type Asked = InputOf<typeof invoices, "issue">;

/** One kurta of ₹1,349.10 with 5% in the price, as in the worked example of the store. */
export const kurta = {
  source: "kurta",
  title: "Indigo kurta",
  detail: "Size M",
  code: "6211",
  unit: null,
  quantity: 1,
  unitNet: 142_762,
  discount: 14_276,
  net: 128_486,
  taxes: ["CGST", "SGST"].map((name) => ({
    name,
    rate: 25_000,
    taxable: 128_486,
    amount: 3212,
  })),
  gross: 134_910,
  noTax: null,
};

export const orderOf = (sourceId: string, more: Partial<Asked> = {}): Asked => ({
  once: `shop:${sourceId}:invoice`,
  kind: "invoice",
  source: "shop",
  sourceId,
  issuer: null,
  currency: "INR",
  language: "en-IN",
  buyer: { name: "Meera Sharma", place: null, taxNumber: null },
  place: null,
  suppliedAt: Date.parse("2026-12-26T09:00:00Z"),
  lines: [kurta],
  ...more,
});
export const creditOf = (sourceId: string): Asked =>
  orderOf(sourceId, { once: `shop:${sourceId}:credit`, kind: "credit_note" });

/** Stands for an add-on that registers each document with a tax office before the buyer has it. */
const register = job("tax_office.register", { id: Schema.String });

function taxOffice(automatic: boolean) {
  const office = { losesReply: false };
  const registered = new Map<string, string>();
  const module = defineModule(contract("tax_office", { operations: {} }), {
    migrations: [],
    handlers: {},
    answers: [
      answerTo(
        invoices,
        "issued",
        Effect.fnUntraced(function* ({ id }) {
          if (automatic) {
            const save = yield* (yield* Jobs).save(register, { id }, { key: id });
            yield* save;
          }
          return { authority: "office" };
        }),
      ),
    ],
    jobs: [
      doing(
        register,
        Effect.fnUntraced(function* ({ id }) {
          const input = { id, authority: "office" };
          const { action, submission } = yield* ask(invoices, "begin_registration", input);
          if (action === "done") return;
          const found = registered.get(submission);
          if (found && action === "submit")
            return yield* Effect.die(new Error("Duplicate submission"));
          const number = found ?? `IRN-${submission}`;
          if (!found) registered.set(submission, number);
          if (office.losesReply) return yield* Effect.die(new Error("The reply was lost."));
          yield* ask(invoices, "record_registration", {
            ...input,
            result: { status: "accepted", registration: { number, code: "signed" } },
          });
        }),
      ),
    ],
  });
  return { module, office };
}

/** A restore scans the whole archive, so each site needs its own part of the test bucket. */
function archive(real: R2Bucket) {
  const prefix = `${crypto.randomUUID()}/`;
  const keyOf = (key: string) => prefix + key;
  const state = { isDown: false, stopCopy: false };
  const files = new Proxy(real, {
    get(bucket, name: keyof R2Bucket) {
      if (state.isDown) throw new Error("The bucket is down.");
      switch (name) {
        case "list":
          return async (options: R2ListOptions = {}) => {
            const page = await bucket.list({ ...options, prefix: keyOf(options.prefix ?? "") });
            return {
              ...page,
              objects: page.objects.map(({ key, size }) => ({
                key: key.slice(prefix.length),
                size,
              })),
            };
          };
        case "delete":
          return (keys: string | string[]) =>
            bucket.delete(Array.isArray(keys) ? keys.map(keyOf) : keyOf(keys));
        case "put":
          return (key: string, value: Parameters<R2Bucket["put"]>[1], options?: R2PutOptions) => {
            if (state.stopCopy && key.endsWith(".json"))
              throw new Error("The document archive stopped.");
            return bucket.put(keyOf(key), value, options);
          };
        case "get":
          return (key: string, options?: R2GetOptions) => bucket.get(keyOf(key), options);
        case "head":
          return (key: string) => bucket.head(keyOf(key));
        default:
          throw new Error(`Unexpected bucket operation: ${name}`);
      }
    },
  });
  return { files, state };
}

interface Options {
  readonly definition?: SiteDefinition;
  /** With an add-on that registers documents. */
  readonly registers?: boolean | "queued";
}

/** Starts the module with a real database and bucket, a clock, and a browser that can be down. */
export async function openSite({ registers = false, definition: site = definition }: Options = {}) {
  const clock = { now: Date.parse("2026-12-26T09:00:00Z") };
  const browser = { isDown: false };
  const { files, state: bucket } = archive(env.FILES);
  const { module, office } = taxOffice(registers === "queued");
  const all = [invoicesModule, ...(registers ? [module] : [])];
  const printer = Layer.succeed(Printer, {
    print: (page) =>
      Effect.suspend(() => {
        if (browser.isDown)
          return Effect.fail(new PrintFailed({ message: "The browser is down." }));
        return Effect.succeed(new TextEncoder().encode(`%PDF\n${page}`));
      }),
  });
  const opened = await openModules({
    definition: site,
    address: "https://rangrez.example",
    clock,
    modules: [...all, attentionModule(all)],
    layer: Layer.mergeAll(printer, Layer.succeed(Bucket, files)),
    onFailedJob: ({ name }) => {
      if (!browser.isDown && !bucket.isDown && !bucket.stopCopy)
        throw new Error(`The job ${name} failed.`);
    },
  });
  const { asking, context, during, serve, settle } = opened;
  const web = HttpRouter.toWebHandler(
    invoiceRoutes.pipe(Layer.provide(Layer.succeedContext(context))),
    { disableLogger: true },
  );
  const fetchPage = serve(web.handler);
  const askInvoices = asking<OperationsOf<typeof invoices>>();
  const askAttention = asking<OperationsOf<typeof attention | typeof jobs>>();
  const asStaff = { staff: bookkeeper };

  return {
    clock,
    browser,
    bucket,
    office,
    /** A message already in transit can arrive after a restore. Acknowledging it ends retries. */
    inTransit: () => {
      const message = opened.queue.find(({ name }) => name === register._tag);
      if (!message) throw new Error("No registration is queued.");
      opened.queue.splice(opened.queue.indexOf(message), 1);
      return () => opened.deliver(message);
    },
    settle,
    advanceTo: opened.advanceTo,
    tick: opened.tick,
    release: opened.release,
    /** What Studio asks for. */
    ask: askInvoices,
    asStaff,
    attention: () => askAttention("attention.list", {}, asStaff),
    /** `next` is the number of another program's next invoice. */
    saveIssuer: (
      issuer: Partial<IssuerForm> = {},
      { id = null, next = null }: { id?: string | null; next?: number | null } = {},
    ) =>
      askInvoices(
        "invoices.save_issuer",
        { id, issuer: { ...rangrez, ...issuer }, next: { invoice: next, credit_note: null } },
        asStaff,
      ),
    /** What the shop does in the transaction that sends a parcel. `then` comes after it. */
    issue: (asked: Asked, then: Effect.Effect<void, Refusal> = Effect.void) =>
      during(
        Effect.flatMap(Database, ({ transaction }) =>
          transaction(Effect.tap(ask(invoices, "issue", asked), () => then)),
        ),
      ),
    request: (input: InputOf<typeof invoices, "request">) =>
      during(ask(invoices, "request", input)),
    creditGroups: (sourceId: string, lines: InputOf<typeof invoices, "credit_groups">["lines"]) =>
      during(ask(invoices, "credit_groups", { source: "shop", sourceId, lines })),
    available: (sourceId: string) =>
      during(ask(invoices, "available", { source: "shop", sourceId })),
    copies: (sourceId: string) =>
      during(ask(invoices, "copies", { source: "shop", ids: [sourceId] })),
    remaining: (sourceId: string) =>
      during(ask(invoices, "remaining", { source: "shop", sourceId })),
    correct: (sourceId: string, number: string) =>
      during(
        ask(invoices, "correct", {
          once: `correction:${number}`,
          source: "shop",
          sourceId,
          number,
          reason: "Buyer name",
          buyer: { name: "Meera Kapoor", place: null, taxNumber: null },
        }),
      ),
    /** What an add-on says once a tax office has answered. */
    begin: (id: string) => during(ask(invoices, "begin_registration", { id, authority: "office" })),
    register: (id: string) =>
      during(
        ask(invoices, "record_registration", {
          id,
          authority: "office",
          result: {
            status: "accepted",
            registration: { number: "IRN-7781", code: "signed" },
          },
        }),
      ),
    reject: (id: string) =>
      during(
        ask(invoices, "record_registration", {
          id,
          authority: "office",
          result: {
            status: "rejected",
            reason: "Missing buyer reference",
          },
        }),
      ),
    attach: (sourceId: string) =>
      during(ask(invoices, "attach", { once: `shop:${sourceId}:invoice` })),
    open: (url: string) => fetchPage(new Request(url)),
    /** The copies and the PDFs in the bucket, without the name that it has. */
    files: async () =>
      (await files.list()).objects
        .map(({ key }) => key)
        .filter((key) => key.endsWith(".json") || key.endsWith(".pdf")),
    /** The site is made anew somewhere else, with only these files. */
    moveBucket: async (kept: readonly string[]) => {
      const { objects } = await files.list();
      await files.delete(objects.flatMap(({ key }) => (kept.includes(key) ? [] : [key])));
    },
    /** Copies the database, and gives back what puts the copy in its place. The bucket stays. */
    backUp: () => opened.backUp([]),
  };
}
