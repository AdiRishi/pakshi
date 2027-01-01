import { type SiteDefinition, siteFormat } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { StaffAddresses } from "@repo/email";
import type { email } from "@repo/email/contract";
import {
  cloudflareDelivery,
  emailServiceLayer,
  emailModule,
  simulatedDelivery,
  simulatedEmailMigrations,
  simulatedEmails,
} from "@repo/email/runtime";
import { Files } from "@repo/files";
import { filesLayer, filesModule } from "@repo/files/runtime";
import type { InputOf, OperationsOf } from "@repo/module/contract";
import type { Answer } from "@repo/module/host";
import {
  answerTo,
  ask,
  Bucket,
  CodesADay,
  Database,
  type Module,
  Settings,
  type Visitor,
} from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { accounts, groups } from "../src/contract/index.ts";
import { Accounts as Directory, CurrentAccount } from "../src/index.ts";
import {
  accountPages,
  accountsModule,
  Auth,
  countPasskeyOwners,
  groupsModule,
  eraseAgain,
  linkForAccount,
  tokenIn,
  signedInLayer,
  stillAllowed,
} from "../src/runtime.ts";
import { Browser } from "./browser.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

type Accounts = NonNullable<SiteDefinition["accounts"]>;

const definitionWith = (
  accounts: Partial<Accounts> = {},
  site: Partial<SiteDefinition> = {},
): SiteDefinition => ({
  format: siteFormat,
  name: "Tom & <Asha>",
  timeZone: "Asia/Kolkata",
  languages: ["en-GB", "fr"],
  collections: { partners: { made: "records", fields: {} } },
  pages: {},
  email: { from: "hello@school.example" },
  accounts: { join: "anyone", signInWith: ["email"], fields: {}, ...accounts },
  secrets: [],
  handlers: {
    events: ["account.created", "account.joined", "account.deleted"].map((event) => ({
      event,
      name: "Hear it",
    })),
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
  ...site,
});

interface Options extends Partial<
  Pick<
    SiteDefinition,
    "timeZone" | "pages" | "turnstile" | "languages" | "texts" | "payments" | "shop"
  >
> {
  readonly clock?: { now: number };
  readonly accounts?: Partial<Accounts>;
  /** Stands for a mail service that takes nothing. Its code is Cloudflare's own. */
  readonly refusesEmails?: string;
  /** What its host sends in a day. */
  readonly codesADay?: number;
}

const refusing = (code: string) =>
  cloudflareDelivery({
    send: () => Promise.reject(Object.assign(new Error("No."), { code })),
  });

type Move = NonNullable<typeof accounts.hooks>["moved"]["input"]["Type"];

const secret = Redacted.make("secret");

/** Starts the module. */
export async function openSite({
  clock,
  accounts: settings,
  refusesEmails,
  codesADay,
  ...definition
}: Options = {}) {
  const moves: Move[] = [];
  const school: Module = {
    id: "school",
    migrations: [],
    answers: [
      answerTo(accounts, "moved", (move) =>
        Effect.sync(() => {
          moves.push(move);
        }),
      ),
      answerTo(accounts, "sets", () =>
        Effect.succeed([
          {
            name: "tutors",
            needs: "staff.edit" as const,
            isIn: "accounts.email LIKE '%@school.example'",
          },
        ]),
      ),
    ],
  };
  const site = await openModules({
    ...(clock && { clock }),
    definition: definitionWith(settings, definition),
    address: "https://school.example",
    modules: [
      emailModule<never>(() => [], { stillAllowed }),
      filesModule,
      accountsModule,
      groupsModule,
      { id: "email-simulation", migrations: simulatedEmailMigrations },
      school,
    ],
    ...(refusesEmails !== undefined && { onFailedJob: () => undefined }),
    layer: (storage) =>
      Layer.merge(signedInLayer, Auth.layer({ storage, secret })).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            emailServiceLayer.pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  filesLayer({ bucket: env.FILES, secret }),
                  refusesEmails === undefined ? simulatedDelivery : refusing(refusesEmails),
                  Layer.succeed(StaffAddresses, {
                    list: () => Effect.succeed([]),
                    find: (email) => Effect.succeed({ email, language: null, permissions: null }),
                  }),
                ),
              ),
            ),
            Settings.layer({ GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "hidden" }),
            Layer.succeed(Bucket, env.FILES),
            Layer.succeed(CodesADay, { most: codesADay ?? null }),
          ),
        ),
      ),
  });
  const { during } = site;
  /** The visitor as the Runtime knows them, who has only a cookie. */
  const known = (visitor: Visitor): Visitor => ({
    ...visitor,
    session: visitor.session && tokenIn(visitor.session, secret),
  });
  const pages = HttpRouter.toWebHandler(
    accountPages.pipe(Layer.provideMerge(Layer.succeedContext(site.context))),
    { disableLogger: true },
  );
  const serve = site.serve(pages.handler);

  const call = site.asking<OperationsOf<typeof accounts | typeof groups>>();
  const emails = async (skip = 0) => {
    await site.settle();
    return during(simulatedEmails(skip));
  };

  return {
    moves,
    mail: site.asking<OperationsOf<typeof email>>(),
    during,
    call,
    describeFiles: (ids: readonly string[]) =>
      during(Files.use(({ describe }) => describe(ids, { private: true }))),
    passkeys: (browser: Browser) =>
      call("accounts.list_passkeys", {}, { visitor: known(visitorOf(browser)) }),
    async backUp() {
      // A restore applies the current erasure record, even when the snapshot predates it.
      const rewind = await site.backUp(["accounts_erased"]);
      return async () => {
        await rewind();
        await during(eraseAgain);
      };
    },
    /** Deploys the site again with other accounts. It gives the reason if that can't be. */
    deploy: (next: Partial<Accounts>, changes: Pick<Options, "languages"> = {}) =>
      site
        .release(definitionWith(next, { ...definition, ...changes }))
        .catch(({ message }: Error) => message),
    /** Only prepares the release, so visitors never get it. */
    prepare: (next: Partial<Accounts>) => site.prepare(definitionWith(next)),
    browser: (address = "203.0.113.7") =>
      new Browser(async (request, visitor) => serve(request, { visitor: known(visitor) }), address),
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
    ) => site.ask(name, input, { ...caller, ...(visitor && { visitor: known(visitor) }) }),
    /** Who somebody is that another module has an order of. */
    findOrAdd: async (person: InputOf<typeof accounts, "find_or_add">) =>
      (await during(ask(accounts, "find_or_add", person))).id,
    bringIn: (...input: Parameters<Directory["Service"]["bringIn"]>) =>
      during(Directory.use(({ bringIn }) => bringIn(...input))),
    /** Whose address this is, if they have signed in with it. */
    provenOwnerOf: (email: string) =>
      during(Effect.flatMap(Directory, (all) => all.findByEmail(email, { proven: true }))),
    settle: site.settle,
    tick: site.tick,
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
        { visitor: known(visitor) },
      ),
    currentId: async (visitor: Visitor) =>
      during(
        Effect.flatMap(CurrentAccount, ({ id }) => id),
        { visitor: known(visitor) },
      ),
    /** What the command says before the site gets another address. */
    passkeyOwners: () => during(countPasskeyOwners),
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
