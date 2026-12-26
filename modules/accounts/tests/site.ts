import type { SiteDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { StaffAddresses } from "@repo/email";
import {
  cloudflareDelivery,
  emailServiceLayer,
  emailModule,
  simulatedDelivery,
  simulatedEmailMigrations,
  simulatedEmails,
} from "@repo/email/runtime";
import { filesLayer, filesModule } from "@repo/files/runtime";
import type { Answer } from "@repo/module/host";
import { Database, Settings, type Visitor } from "@repo/module/runtime";
import { html } from "@repo/pages";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { CurrentAccount } from "../src/index.ts";
import {
  AccountDeletion,
  AccountSections,
  GuestMoves,
  accountPages,
  accountsModule,
  linkForAccount,
  sessionIdOf,
  signedInLayer,
} from "../src/runtime.ts";
import { Browser } from "./browser.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
      IMAGES: ImagesBinding;
    }
  }
}

type Accounts = NonNullable<SiteDefinition["accounts"]>;

const definitionWith = (
  accounts: Partial<Accounts> = {},
  site: Partial<SiteDefinition> = {},
): SiteDefinition => ({
  format: 4,
  name: "Tom & <Asha>",
  timeZone: "Asia/Kolkata",
  languages: ["en-GB", "fr"],
  collections: { partners: { made: "records", fields: {} } },
  pages: {},
  email: { from: "hello@school.example" },
  accounts: { join: "anyone", signInWith: ["email"], fields: {}, ...accounts },
  secrets: [],
  handlers: {
    events: ["account.created", "account.joined", "account.deleted"],
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
  ...site,
});

interface Options {
  readonly accounts?: Partial<Accounts>;
  readonly timeZone?: string;
  readonly pages?: SiteDefinition["pages"];
  readonly languages?: SiteDefinition["languages"];
  readonly texts?: NonNullable<SiteDefinition["texts"]>;
  /** Stands for Google. Without it, nothing leaves the site. */
  readonly google?: typeof fetch;
  /** Stands for a mail service that takes nothing. Its code is Cloudflare's own. */
  readonly refusesEmails?: string;
  readonly beforeSending?: () => void;
}

const refusing = (code: string) =>
  cloudflareDelivery({
    send: () => Promise.reject(Object.assign(new Error("No."), { code })),
  });

/**
 * Starts the module. A cart stands for the other modules: it moves when a guest signs in, and goes
 * with the account.
 */
export async function openSite({
  accounts,
  timeZone = "Asia/Kolkata",
  pages: ownPages = {},
  languages = ["en-GB", "fr"],
  texts = {},
  google = () => Promise.reject(new Error("Offline.")),
  refusesEmails,
  beforeSending,
}: Options = {}) {
  const carts = Layer.effectContext(
    Effect.map(Database, ({ sql }) =>
      Context.empty().pipe(
        Context.add(GuestMoves, {
          move: (guest, { id }) =>
            Effect.succeed([sql`UPDATE carts SET owner = ${id} WHERE owner = ${guest}`]),
        }),
        Context.add(AccountDeletion, {
          orRefuse: Effect.die,
          prepare: (accountId) =>
            Effect.succeed([sql`DELETE FROM carts WHERE owner = ${accountId}`]),
        }),
        Context.add(AccountSections, {
          show: () => Effect.succeed([html`<section>Payments</section>`]),
        }),
      ),
    ),
  );
  const site = await openModules({
    definition: definitionWith(accounts, { timeZone, pages: ownPages, languages, texts }),
    address: "https://school.example",
    modules: [
      emailModule<never>(() => []),
      filesModule,
      accountsModule,
      { id: "email-simulation", migrations: simulatedEmailMigrations },
      { id: "carts", migrations: [["CREATE TABLE carts (owner TEXT NOT NULL) STRICT"]] },
    ],
    ...(beforeSending && { beforeSending }),
    ...(refusesEmails !== undefined && { onFailedJob: () => undefined }),
    layer: carts.pipe(
      Layer.provideMerge(signedInLayer),
      Layer.provideMerge(
        Layer.mergeAll(
          emailServiceLayer.pipe(
            Layer.provideMerge(
              Layer.mergeAll(
                refusesEmails === undefined ? simulatedDelivery : refusing(refusesEmails),
                Layer.succeed(StaffAddresses, {
                  list: () => Effect.succeed([]),
                  find: (email) => Effect.succeed({ email, language: null, permissions: null }),
                }),
              ),
            ),
          ),
          filesLayer({ bucket: env.FILES, images: env.IMAGES, secret: Redacted.make("secret") }),
          FetchHttpClient.layer,
          Layer.succeed(FetchHttpClient.Fetch, google),
          Settings.layer({ GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "hidden" }),
        ),
      ),
    ),
  });
  const { during } = site;
  /** The visitor as the Runtime knows them, who has only the secret in their cookie. */
  const known = async (visitor: Visitor): Promise<Visitor> => ({
    ...visitor,
    session: visitor.session && (await Effect.runPromise(sessionIdOf(visitor.session))),
  });
  const pages = HttpRouter.toWebHandler(
    accountPages.pipe(Layer.provideMerge(Layer.succeedContext(site.context))),
    { disableLogger: true },
  );
  const serve = site.serve(pages.handler);

  const emails = async () => {
    await site.settle();
    return during(simulatedEmails(0));
  };

  return {
    /** Deploys the site again with other accounts. It gives the reason if that can't be. */
    deploy: (next: Partial<Accounts>) =>
      site.release(definitionWith(next)).catch(({ message }: Error) => message),
    /** Only prepares the release, so visitors never get it. */
    prepare: (next: Partial<Accounts>) => site.prepare(definitionWith(next)),
    browser: (address = "203.0.113.7") =>
      new Browser(
        async (request, visitor) => serve(request, { visitor: await known(visitor) }),
        address,
      ),
    emails,
    /** The code in the last email to an address. */
    codeFor: async (address: string) => {
      const last = (await emails()).findLast(({ to }) => to === address);
      return /\d{4} \d{4}/u.exec(last?.text ?? "")?.[0] ?? "";
    },
    ask: async (
      name: string,
      input: Json,
      { visitor, ...caller }: NonNullable<Parameters<typeof site.ask>[2]> = {},
    ) => site.ask(name, input, { ...caller, ...(visitor && { visitor: await known(visitor) }) }),
    settle: site.settle,
    /** What the command line prints: a link, or why there is none. */
    linkFor: (email: string) =>
      during(
        linkForAccount(email).pipe(
          Effect.map(({ url }) => url),
          Effect.catchTag("Refusal", ({ message }) => Effect.succeed(message)),
        ),
      ),
    /** What the site's handlers hear, the oldest first. */
    events: async () => {
      await site.settle();
      return site.events;
    },
    /** Who is signed in, as an operation finds out that saves something. */
    inOneGo: async (visitor: Visitor) =>
      during(
        Effect.flatMap(Database, ({ transaction }) =>
          transaction(Effect.flatMap(CurrentAccount, ({ id }) => id)),
        ),
        { visitor: await known(visitor) },
      ),
    currentId: async (visitor: Visitor) =>
      during(
        Effect.flatMap(CurrentAccount, ({ id }) => id),
        { visitor: await known(visitor) },
      ),
    rows: site.rows,
  };
}

/** Goes through the pages as a person does, until the site takes over. */
export async function signIn(
  site: Awaited<ReturnType<typeof openSite>>,
  browser: Browser,
  email: string,
  returnTo = "/",
) {
  const start = await browser.open(
    `/pakshi/sign-in?${new URLSearchParams({ returnTo }).toString()}`,
  );
  const code = await browser.submit(start, "/pakshi/sign-in", { email });
  return browser.submit(code, "/pakshi/sign-in/code", {
    code: await site.codeFor(email.trim().toLowerCase()),
  });
}

/** What a browser's cookies say about its visitor. */
export const visitorOf = ({ cookies }: Browser): Visitor => ({
  session: cookies.get("__Host-pakshi-session") ?? null,
  guest: null,
  preview: null,
  address: null,
});

const Answered = Schema.Struct({
  ok: Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [
    Schema.Record(Schema.String, Schema.Json),
  ]),
});

/** The account in an answer. */
export const accountIn = (answer: Answer) => Schema.decodeUnknownSync(Answered)(answer).ok;
