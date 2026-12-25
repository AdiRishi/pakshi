import type { Json, SiteDefinition } from "@repo/definition";
import { StaffAddresses } from "@repo/email";
import {
  emailLayer,
  emailModule,
  simulatedDelivery,
  simulatedEmailMigrations,
  simulatedEmails,
} from "@repo/email/runtime";
import { filesLayer, filesModule } from "@repo/files/runtime";
import { html } from "@repo/pages";
import { Call, Database, Events, Jobs, Limits, Settings, Site, type Visitor } from "@repo/runtime";
import {
  addRelease,
  deliver,
  dispatcherOf,
  jobMigrations,
  limitsModule,
  migrate,
  releaseMigrations,
  type Answer,
  type JobMessage,
} from "@repo/runtime/host";
import { env } from "cloudflare:workers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { AccountsCalls, AccountsStaffCalls } from "../src/contract/index.ts";
import { AccountDeletion, AccountSections, CurrentAccount, GuestMoves } from "../src/index.ts";
import {
  accountPages,
  accountsLayer,
  accountsModule,
  linkForAccount,
  signedInLayer,
} from "../src/runtime/index.ts";
import { Browser } from "./browser.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      IMAGES: ImagesBinding;
    }
  }
}

type Accounts = NonNullable<SiteDefinition["accounts"]>;

export const definitionWith = (
  accounts: Partial<Accounts> = {},
  site: Partial<SiteDefinition> = {},
): SiteDefinition => ({
  format: 1,
  name: "Tom & <Asha>",
  timeZone: "Asia/Kolkata",
  languages: ["en-GB", "fr"],
  collections: {},
  pages: {},
  email: { from: "hello@school.example" },
  accounts: { join: "anyone", signInWith: ["email"], fields: {}, ...accounts },
  secrets: [],
  handlers: {
    events: ["account.created", "account.deleted"],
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
  readonly sendsEmails?: boolean;
  /** Stands for Google. Without it, nothing leaves the site. */
  readonly google?: typeof fetch;
}

/**
 * Starts the module with a real database. A cart stands for the other modules: it moves when a guest
 * signs in, and goes with the account.
 */
export async function openSite({
  accounts,
  timeZone = "Asia/Kolkata",
  pages: ownPages = {},
  sendsEmails = true,
  google,
}: Options = {}) {
  const { email = { from: "" }, ...silent } = definitionWith(accounts, {
    timeZone,
    pages: ownPages,
  });
  let definition: SiteDefinition = sendsEmails ? { ...silent, email } : silent;
  const queue: JobMessage[] = [];
  const later: Effect.Effect<void>[] = [];
  const carts = Layer.effectContext(
    Effect.map(Database, ({ sql }) =>
      Context.empty().pipe(
        Context.add(GuestMoves, {
          move: (guest, { id }) =>
            Effect.succeed([sql`UPDATE carts SET owner = ${id} WHERE owner = ${guest}`]),
        }),
        Context.add(AccountDeletion, {
          prepare: (accountId) =>
            Effect.succeed([sql`DELETE FROM carts WHERE owner = ${accountId}`]),
        }),
        Context.add(AccountSections, {
          show: () => Effect.succeed([html`<section>Payments</section>`]),
        }),
      ),
    ),
  );
  const app = accountsLayer.pipe(
    Layer.provideMerge(carts),
    Layer.provideMerge(signedInLayer),
    Layer.provideMerge(
      Layer.mergeAll(
        emailLayer.pipe(
          Layer.provide([
            simulatedDelivery,
            Layer.succeed(StaffAddresses, {
              list: () => Effect.succeed([]),
              find: (email) => Effect.succeed({ email, language: null }),
            }),
          ]),
        ),
        filesLayer({ bucket: env.FILES, images: env.IMAGES, secret: Redacted.make("secret") }),
        FetchHttpClient.layer,
        Site.layer({
          send: () => Promise.reject(new Error("No handler runs here.")),
          secret: "secret",
          address: "https://school.example",
        }),
        Settings.layer({ GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "hidden" }),
      ),
    ),
    Layer.provideMerge(
      Events.layer.pipe(
        Layer.provideMerge(
          Jobs.layer({
            sendBatch: async (messages) => {
              queue.push(...messages.map(({ body }) => body));
            },
          }),
        ),
        Layer.provideMerge(Limits.layer(Redacted.make("secret"))),
        Layer.provideMerge(Database.layer(env.DB)),
      ),
    ),
  );
  type Services = Layer.Success<typeof app>;
  const context: Context.Context<Services> = await Effect.runPromise(
    Effect.scoped(Layer.build(app)),
  );
  const callFor = (visitor: Visitor | null, files: readonly File[] = []) => ({
    release: { number: 1, definition },
    extension: null,
    files,
    visitor,
    staff: null,
    run: null,
    rememberGuest: () => undefined,
    after: (work: Effect.Effect<void>) => void later.push(work),
  });
  const during = async <A, E>(
    effect: Effect.Effect<A, E, Call | Services>,
    visitor: Visitor | null = null,
    files: readonly File[] = [],
  ) => {
    const result = await Effect.runPromise(
      effect.pipe(Effect.provideService(Call, callFor(visitor, files)), Effect.provide(context)),
    );
    for (const work of later.splice(0)) await Effect.runPromise(work);
    return result;
  };

  const own = [limitsModule, emailModule, filesModule, accountsModule];
  await during(
    migrate([
      { module: "releases", migrations: releaseMigrations },
      { module: "jobs", migrations: jobMigrations },
      ...own.map(({ id, migrations }) => ({ module: id, migrations })),
      { module: "email-simulation", migrations: simulatedEmailMigrations },
      { module: "carts", migrations: [["CREATE TABLE carts (owner TEXT NOT NULL) STRICT"]] },
    ]),
  );

  await during(addRelease(definition));

  const calls = dispatcherOf([AccountsCalls, AccountsStaffCalls]);
  const jobs = dispatcherOf(own.flatMap((module) => module.jobs ?? []));
  const pages = HttpRouter.toWebHandler(
    accountPages.pipe(Layer.provideMerge(Layer.succeedContext(context))),
    { disableLogger: true },
  );
  const serve = async (request: Request, visitor: Visitor) => {
    const answer = await pages.handler(
      request,
      Context.make(Call, callFor(visitor)).pipe(
        Context.add(FetchHttpClient.Fetch, google ?? (() => Promise.reject(new Error("Offline.")))),
      ),
    );
    for (const work of later.splice(0)) await Effect.runPromise(work);
    return answer;
  };

  const emails = async () => {
    for (const message of queue.splice(0))
      if (message.name === "email.deliver")
        await during(deliver({ message, attempts: 1, dead: false }, jobs.run));
      else events.push(message);
    return during(simulatedEmails(0));
  };
  const events: JobMessage[] = [];

  return {
    /** Deploys the site again with other accounts. It gives the reason if that can't be. */
    deploy: (next: Partial<Accounts>) =>
      during(
        Effect.gen(function* () {
          const wanted = definitionWith(next);
          yield* accountsModule.prepare?.(wanted) ?? Effect.void;
          const number = yield* addRelease(wanted);
          definition = wanted;
          return number;
        }).pipe(Effect.catchTag("Refusal", ({ message }) => Effect.succeed(message))),
      ),
    browser: (address = "203.0.113.7") => new Browser(serve, address),
    emails,
    /** The code in the last email to an address. */
    codeFor: async (address: string) => {
      const last = (await emails()).findLast(({ to }) => to === address);
      return /\d{4} \d{4}/u.exec(last?.text ?? "")?.[0] ?? "";
    },
    ask: (call: string, input: Json, visitor: Visitor | null = null, files?: readonly File[]) =>
      during(calls.answer(call, input), visitor, files) satisfies Promise<Answer>,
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
      await emails();
      return events.map(({ payload }) => payload);
    },
    currentId: (visitor: Visitor) =>
      during(
        Effect.flatMap(CurrentAccount, ({ id }) => id),
        visitor,
      ),
    rows: async (statement: string) => (await env.DB.prepare(statement).all()).results,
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
