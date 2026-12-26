import { accessServiceLayer, accessModule } from "@repo/access/runtime";
import { Accounts, CurrentAccount } from "@repo/accounts";
import { dataLayer, dataModule } from "@repo/data/runtime";
import { pretendEmail } from "@repo/email/pretend";
import { Files, Shelf } from "@repo/files";
import { invoicesModule, pretendPrinter } from "@repo/invoices/runtime";
import { Bucket, Settings, type Site } from "@repo/module/runtime";
import { Books, Providers } from "@repo/payments";
import type { PaymentsCalls, PaymentsInput } from "@repo/payments/contract";
import type { PaymentsStaffCalls } from "@repo/payments/contract/staff";
import {
  aboutWith,
  afterDeletingLayer,
  findSiteProvider,
  noticeRoute,
  openSiteProvider,
  paymentRoutes,
  paymentsLayer,
  paymentsModule,
} from "@repo/payments/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import { kitepay } from "guide:kitepay";
import { PretendKitepay } from "guide:pretend-kitepay";
import { defineSite } from "pakshi";
import { createSiteWorker } from "pakshi/worker";
import { vi } from "vitest";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

const address = "https://theatre.example";
const minute = 60_000;
export const day = 24 * 60 * minute;

const theatre = defineSite({
  name: "Port Louis Theatre",
  timeZone: "Indian/Mauritius",
  languages: ["en"],
  email: { from: "tickets@theatre.example" },
  payments: { currencies: { MUR: kitepay } },
  data: {},
});

const providers = Layer.effect(
  Providers,
  Effect.map(Effect.context<Settings | Site>(), (services) =>
    Providers.of({
      about: aboutWith(findSiteProvider),
      missing: () => Effect.succeed([]),
      get: (name) => Effect.provideContext(openSiteProvider(name), services),
    }),
  ),
).pipe(
  Layer.provide(
    Settings.layer({
      KITEPAY_MERCHANT: "1234",
      KITEPAY_KEY: "test_right",
      KITEPAY_NOTICES: "right-notices",
    }),
  ),
);

/** Nobody signs in at this theatre, and nobody uploads anything. */
const others = Layer.mergeAll(
  Layer.mock(CurrentAccount, { id: Effect.succeed(null) }),
  Layer.mock(Accounts, { describe: () => Effect.succeed(new Map()) }),
  Layer.mock(Files, { use: () => [] }),
  Layer.mock(Shelf, {}),
  pretendEmail(() => undefined),
);

type Sale = Partial<PaymentsInput<"payments.start">>;

/**
 * The payment engine beside a real site Worker with the provider of the guide, which asks a pretend
 * Kitepay. The test moves the clock of all of them.
 */
export async function openTheatre() {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-10T09:00:00Z") });
  const company = new PretendKitepay();
  const line = { isCut: false };
  vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) => {
    if (line.isCut) throw new Error("The network is down, and the key was test_right.");
    return company.answer(new Request(input, init));
  });

  const worker = createSiteWorker({
    site: theatre,
    handler: { fetch: () => new Response("A page") },
  });
  const secret = "shared";
  const send = (request: Request) =>
    worker.fetch(request, {
      PAKSHI_SECRET: secret,
      PAKSHI: { fetch: () => Promise.reject(new Error("The provider needs no Runtime.")) },
    });
  const asked = await send(
    new Request(`${address}/pakshi/definition`, { headers: { Authorization: `Bearer ${secret}` } }),
  );

  const opened = await openModules({
    definition: await asked.json(),
    address,
    site: { send, secret },
    clock: {
      get now() {
        return Date.now();
      },
      set now(time) {
        vi.setSystemTime(time);
      },
    },
    modules: [dataModule, accessModule, invoicesModule, paymentsModule(findSiteProvider)],
    layer: paymentsLayer.pipe(
      Layer.provideMerge(accessServiceLayer),
      Layer.provideMerge(dataLayer),
      Layer.provideMerge(Layer.mergeAll(afterDeletingLayer, providers, Books.layer)),
      Layer.provideMerge(Layer.mergeAll(others, pretendPrinter, Layer.succeed(Bucket, env.FILES))),
    ),
    caller: {
      staff: {
        id: "m",
        name: "Mira",
        email: "m@x.example",
        permissions: ["payments.read", "payments.record", "payments.refund"],
        hasAuthenticator: true,
        passedSecondStep: true,
        language: "en",
      },
    },
  });
  const call = opened.asking<RpcGroup.Rpcs<typeof PaymentsCalls>>();
  const staff = opened.asking<RpcGroup.Rpcs<typeof PaymentsStaffCalls>>();
  const pages = HttpRouter.toWebHandler(
    Layer.mergeAll(paymentRoutes, noticeRoute).pipe(
      Layer.provideMerge(Layer.succeedContext(opened.context)),
    ),
    { disableLogger: true },
  );
  const serve = opened.serve(pages.handler);
  const visitor = { session: null, guest: "a browser", preview: null, address: "192.0.2.1" };
  const visit = (path: string, init?: RequestInit) =>
    serve(new Request(new URL(path, address), init), { visitor });

  return {
    company,
    line,
    rows: opened.rows,
    staff,
    advance: (time: number) => opened.advanceTo(Date.now() + time),
    start: (sale: Sale = {}) =>
      call(
        "payments.start",
        {
          title: "Two seats",
          amount: { $money: [2000, "MUR"] },
          returnTo: "/thanks",
          cameFrom: "/",
          buyer: { name: null, email: "asha@home.example", place: null },
          metadata: {},
          creates: null,
          opens: null,
          until: null,
          every: null,
          first: null,
          for: null,
          once: null,
          ...sale,
        },
        { visitor },
      ),
    /** Says yes on Pakshi's page. The answer names Kitepay's page, or `null` if it leads nowhere. */
    agree: async (url: string) => {
      const html = await (await visit(url)).text();
      const body = new FormData();
      for (const [, name = "", value = ""] of html.matchAll(
        /<input type="hidden" name="([^"]*)" value="([^"]*)"/gu,
      ))
        body.append(name, value.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
      const next = await visit(url, { method: "POST", body, headers: { Origin: address } });
      const [, checkout] =
        /href="https:\/\/pay\.kitepay\.example\/([\da-f-]{36})"/u.exec(await next.text()) ?? [];
      return checkout ?? null;
    },
    /** The buyer comes back from Kitepay's page. */
    comeBack: async (url: string) => {
      await visit(`${new URL(url).pathname}/back`);
      await opened.settle();
    },
    /** Something arrives at the address for Kitepay's notices. */
    notify: async (message: { readonly headers: Headers; readonly body: string }) => {
      const { status } = await visit("/pakshi/webhooks/kitepay", { method: "POST", ...message });
      await opened.settle();
      return status;
    },
    payment: async (id: string) => call("payments.get", { id }),
    /** Gives back all of it, or a part. */
    refund: async (payment: string, minorUnits?: number) => {
      const part = minorUnits === undefined ? null : { $money: [minorUnits, "MUR"] as const };
      await call("payments.refund", {
        payment,
        record: null,
        amount: part,
        keep: part && true,
        once: part && `part of ${minorUnits}`,
      });
      await opened.settle();
    },
  };
}
