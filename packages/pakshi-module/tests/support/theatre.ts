import { accessServiceLayer, accessModule } from "@repo/access/runtime";
import type { accounts } from "@repo/accounts/contract";
import {
  accountsModule,
  Auth,
  signedInLayer,
  simulatedSession,
  tokenIn,
} from "@repo/accounts/runtime";
import { Collections } from "@repo/data";
import { dataModule } from "@repo/data/runtime";
import { fromPakshi } from "@repo/definition/hosting";
import { visitorCookieName, type CallMessage } from "@repo/definition/wire";
import { pretendEmail } from "@repo/email/pretend";
import { filesLayer, filesModule } from "@repo/files/runtime";
import { invoicesModule, pretendPrinter } from "@repo/invoices/runtime";
import { siteModule } from "@repo/kernel";
import type { InputOf, OperationsOf } from "@repo/module/contract";
import { Bucket, CodesADay, Settings, type Site, type Visitor } from "@repo/module/runtime";
import { Books, Providers } from "@repo/payments";
import type { payments } from "@repo/payments/contract";
import type { money } from "@repo/payments/contract/staff";
import {
  aboutWith,
  findSiteProvider,
  noticeRoute,
  openSiteProvider,
  paymentRoutes,
  paymentsModule,
} from "@repo/payments/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { defineSite } from "pakshi";
import { createSiteWorker } from "pakshi/worker";
import { assert, type TestContext } from "vitest";

import { kitepay } from "./kitepay.ts";
import { PretendKitepay } from "./pretend-kitepay.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

const address = "https://theatre.example";
export const day = 86_400_000;

const theatre = (provider: ReturnType<typeof kitepay>) => ({
  site: defineSite({
    name: "Port Louis Theatre",
    timeZone: "Indian/Mauritius",
    languages: ["en"],
    email: { from: "tickets@theatre.example" },
    payments: { currencies: { MUR: provider } },
    data: {},
  }),
  handler: { fetch: () => new Response("A page") },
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
);

const secret = Redacted.make("theatre");
const files = filesLayer({ bucket: env.FILES, secret });

type Sale = Partial<InputOf<typeof payments, "start">>;

/**
 * The payment engine beside a real site Worker with the provider for Kitepay, which asks a pretend
 * Kitepay. The test moves the clock of all of them.
 */
export async function openTheatre(
  { onTestFinished }: TestContext,
  build: (provider: ReturnType<typeof kitepay>) => Parameters<typeof createSiteWorker>[0] = theatre,
) {
  const clock = { now: Date.parse("2027-03-10T09:00:00Z") };
  const company = new PretendKitepay(() => clock.now);
  const settings = {
    KITEPAY_MERCHANT: "theatre-merchant",
    KITEPAY_KEY: "test_right",
    KITEPAY_NOTICES: "right-notices",
  };
  const provider = kitepay((request) => company.answer(request));
  const worker = createSiteWorker(build(provider));
  const runtime = {
    async fetch(request: Request): Promise<Response> {
      const { call, input, visitor, ...caller } = await request.json<CallMessage>();
      const session = visitor?.session ? tokenIn(visitor.session, secret) : null;
      return Response.json(
        await opened.ask(call, input, {
          ...caller,
          visitor: visitor && { ...visitor, session },
        }),
      );
    },
  };
  const send = (request: Request): Promise<Response> =>
    worker.fetch(request, { PAKSHI: runtime }, fromPakshi);
  const asked = await send(new Request(`${address}/pakshi/definition`));

  const opened = await openModules({
    definition: await asked.json(),
    address,
    site: { send },
    clock,
    modules: [
      siteModule,
      accountsModule,
      filesModule,
      dataModule,
      accessModule,
      invoicesModule,
      paymentsModule(findSiteProvider),
    ],
    layer: (storage) =>
      accessServiceLayer.pipe(
        Layer.provideMerge(Collections.layer),
        Layer.provideMerge(Layer.mergeAll(providers, Books.layer, signedInLayer)),
        Layer.provideMerge(
          Layer.mergeAll(
            Auth.layer({ storage, secret }),
            Layer.succeed(CodesADay, { most: null }),
            Settings.layer(settings),
            files,
            pretendEmail(() => undefined),
            pretendPrinter,
            Layer.succeed(Bucket, env.FILES),
          ),
        ),
      ),
  });
  const call = opened.asking<OperationsOf<typeof payments>>();
  const staff = opened.asking<OperationsOf<typeof money>>({
    staff: {
      id: "m",
      name: "Mira",
      email: "m@x.example",
      permissions: ["payments.read", "payments.record", "payments.refund"],
      hasAuthenticator: true,
      passedSecondStep: true,
      language: "en",
    },
  });
  const pages = HttpRouter.toWebHandler(
    Layer.mergeAll(paymentRoutes, noticeRoute).pipe(
      Layer.provideMerge(Layer.succeedContext(opened.context)),
    ),
    { disableLogger: true },
  );
  onTestFinished(pages.dispose);
  const serve = opened.serve(pages.handler);
  let cookie = "";
  let visitor: Visitor = { session: null, guest: "a browser", preview: null, address: "192.0.2.1" };
  const visit = (path: string, init?: RequestInit) =>
    serve(new Request(new URL(path, address), init), { visitor });

  const agree = async (url: string): Promise<string | null> => {
    const body = new FormData();
    await new HTMLRewriter()
      .on('input[type="hidden"]', {
        element(input) {
          const name = input.getAttribute("name");
          if (name)
            body.append(
              name,
              (input.getAttribute("value") ?? "")
                .replaceAll("&quot;", '"')
                .replaceAll("&amp;", "&"),
            );
        },
      })
      .transform(await visit(url))
      .text();
    const next = await visit(url, { method: "POST", body, headers: { Origin: address } });
    let checkout: string | null = null;
    await new HTMLRewriter()
      .on('a[href^="https://pay.kitepay.example/"]', {
        element(link) {
          const target = link.getAttribute("href");
          if (target) checkout = new URL(target).pathname.slice(1);
        },
      })
      .transform(next)
      .text();
    return checkout;
  };

  return {
    company,
    settings,
    during: opened.during,
    signIn: async (email: string) => {
      const account = opened.asking<OperationsOf<typeof accounts>>();
      const { id } = await account("accounts.add", { person: { email }, invite: null });
      const session = await opened.during(simulatedSession(id));
      cookie = `${visitorCookieName("session", new URL(address))}=${session}`;
      visitor = { ...visitor, session: tokenIn(session, secret) };
    },
    page: async (path: string) =>
      worker.fetch(new Request(new URL(path, address), { headers: { cookie } }), {
        PAKSHI: runtime,
      }),

    backUp: () => opened.backUp([]),
    staff,
    advance: (time: number) => opened.advanceTo(clock.now + time),
    start: (sale: Sale = {}) =>
      call(
        "payments.start",
        {
          title: "Two seats",
          amount: { $money: [2000, "MUR"] },
          returnTo: "/thanks",
          cameFrom: "/",
          buyer: { name: null, email: "asha@home.example", place: null },
          taxCode: null,
          times: null,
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
    agree,
    checkout: async (url: string) => {
      const id = await agree(url);
      assert(id, "The payment page should lead to Kitepay");
      return id;
    },
    /** The buyer comes back from Kitepay's page. */
    comeBack: async (url: string) => {
      await visit(`${new URL(url).pathname}/back`);
      // Deliver site handlers too. The default queue records their events without running them.
      for (let job = opened.queue.shift(); job; job = opened.queue.shift()) {
        if (!(await opened.deliver(job))) throw new Error(`Failed to deliver ${job.name}`);
      }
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
