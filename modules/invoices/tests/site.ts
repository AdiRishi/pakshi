import type { SiteDefinition } from "@repo/definition";
import { attentionLayer, attentionModule } from "@repo/kernel";
import type { AttentionCalls } from "@repo/kernel/contract";
import { contract, type InputOf, type OperationsOf } from "@repo/module/contract";
import {
  answerTo,
  ask,
  Bucket,
  Database,
  defineModule,
  Refusal,
  type Staff,
} from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { inObject } from "@repo/testing/site-object";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import type * as RpcGroup from "effect/rpc/RpcGroup";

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

const definition: SiteDefinition = {
  format: 4,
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

export const rangrez: IssuerForm = {
  legalName: "Rangrez Textiles Private Limited",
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
const kurta = {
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
  suppliedOn: "2026-12-26",
  lines: [kurta],
  ...more,
});
export const creditOf = (sourceId: string): Asked =>
  orderOf(sourceId, { once: `shop:${sourceId}:credit`, kind: "credit_note" });

/** Stands for an add-on that registers each document with a tax office before the buyer has it. */
const taxOffice = defineModule(contract("tax_office", { operations: {} }), {
  migrations: [],
  handlers: {},
  answers: [answerTo(invoices, "issued", () => Effect.succeed({ registers: true }))],
});

interface Options {
  /** With an add-on that registers documents. */
  readonly registers?: boolean;
}

/** Starts the module with a real database and bucket, a clock, and a browser that can be down. */
export async function openSite({ registers = false }: Options = {}) {
  const clock = { now: Date.parse("2026-12-26T09:00:00Z") };
  const browser = { isDown: false, printed: 0 };
  const problems: string[] = [];
  const all = [invoicesModule, ...(registers ? [taxOffice] : [])];
  const printer = Layer.succeed(Printer, {
    print: () =>
      Effect.suspend(() => {
        if (browser.isDown)
          return Effect.fail(new PrintFailed({ message: "The browser is down." }));
        browser.printed += 1;
        return Effect.succeed(new TextEncoder().encode("%PDF"));
      }),
  });
  const site = await openModules({
    definition,
    address: "https://rangrez.example",
    clock,
    modules: [...all, attentionModule(all)],
    layer: attentionLayer(all).pipe(
      Layer.provideMerge(Layer.mergeAll(printer, Layer.succeed(Bucket, env.FILES))),
    ),
    onFailedJob: ({ name }) => problems.push(name),
  });
  const { asking, context, during, rows, serve, settle } = site;
  const web = HttpRouter.toWebHandler(
    invoiceRoutes.pipe(Layer.provide(Layer.succeedContext(context))),
    { disableLogger: true },
  );
  const fetchPage = serve(web.handler);
  const askInvoices = asking<OperationsOf<typeof invoices>>();
  const askAttention = asking<RpcGroup.Rpcs<typeof AttentionCalls>>();
  const asStaff = { staff: bookkeeper };

  return {
    clock,
    browser,
    /** The names of the jobs that the queue would bring again. */
    problems,
    settle,
    advanceTo: site.advanceTo,
    tick: site.tick,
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
    /** What an add-on says once a tax office has answered. */
    register: (id: string) =>
      during(ask(invoices, "registered", { id, number: "IRN-7781", code: "signed" })),
    attach: (sourceId: string) =>
      during(ask(invoices, "attach", { once: `shop:${sourceId}:invoice` })),
    open: (url: string) => fetchPage(new Request(url)),
    files: async () => (await env.FILES.list()).objects.map(({ key }) => key),
    /** Copies the database, and gives back what puts the copy in its place. The bucket stays. */
    backUp: async () => {
      const takenAt = clock.now;
      const tables = await rows(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name GLOB 'invoices_*'",
      );
      const names = tables.map(({ name }) => String(name));
      await inObject(({ sql }) => {
        for (const name of names) sql.exec(`CREATE TABLE copy_${name} AS SELECT * FROM ${name}`);
      });
      return () =>
        inObject((storage) =>
          storage.transactionSync(() => {
            storage.sql.exec("PRAGMA defer_foreign_keys = 1");
            for (const name of names) {
              storage.sql.exec(`DELETE FROM ${name}`);
              storage.sql.exec(`INSERT INTO ${name} SELECT * FROM copy_${name}`);
            }
            storage.sql.exec(
              "INSERT INTO pakshi_restores VALUES ('rewind', ?, ?)",
              takenAt,
              clock.now,
            );
          }),
        );
    },
  };
}
