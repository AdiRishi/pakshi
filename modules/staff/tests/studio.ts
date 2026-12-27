import { type SiteDefinition, siteFormat } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import {
  cloudflareDelivery,
  emailServiceLayer,
  emailModule,
  simulatedDelivery,
  simulatedEmailMigrations,
  simulatedEmails,
} from "@repo/email/runtime";
import { noFiles } from "@repo/files/pretend";
import { activityModule, attentionModule } from "@repo/kernel";
import type { Answer } from "@repo/module/host";
import { Bucket } from "@repo/module/runtime";
import { codeFrom } from "@repo/testing/authenticator";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { onTestFinished, vi } from "vitest";

import {
  answerSignIn,
  answerStaff,
  linkForOwner,
  removeAddresses,
  staffAddressesServiceLayer,
  staffLayer,
  madeKeysHeader,
  staffModule,
  withMadeKeys,
} from "../src/runtime.ts";
import { shopModule } from "./shop.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

export const password = "correct horse battery";

const origin = "https://studio.example";
const site: SiteDefinition = {
  format: siteFormat,
  name: "Rare birds",
  timeZone: "Europe/London",
  languages: ["en"],
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"], fields: {} },
  collections: {
    walks: { made: "content", fields: { title: { kind: "text" } } },
    sightings: { made: "records", fields: { bird: { kind: "text" } } },
  },
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

/** Somebody's browser. It keeps cookies and sends what a real one sends. */
function browserAt(
  address: string,
  answer: (request: Request) => Promise<Response>,
  cookies = new Map<string, string>(),
) {
  async function send(path: string, body: string | FormData) {
    const response = await answer(
      new Request(new URL(path, origin), {
        method: "POST",
        headers: {
          "CF-Connecting-IP": address,
          Cookie: [...cookies].map((pair) => pair.join("=")).join("; "),
          Origin: origin,
        },
        body,
      }),
    );
    for (const cookie of response.headers.getSetCookie()) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/u.exec(cookie) ?? [];
      if (/max-age=0(?:;|$)/iu.test(cookie)) cookies.delete(name);
      else cookies.set(name, value);
    }
    return response;
  }
  const ask = async (path: string, call: string, input: Json, code?: string) =>
    (await send(path, JSON.stringify({ call, input, code }))).json<Answer>();

  const browser = {
    send,
    /** The browser of somebody who has stolen the cookies. */
    stolenAt: (network: string) => browserAt(network, answer, new Map(cookies)),
    /** Asks as whoever is signed in. */
    call: (call: string, input: Json = {}, code?: string) => ask("/staff/call", call, input, code),
    signIn: (call: string, input: Json) => ask("/staff/sign-in", call, input),
    start: (email: string, secret = password) =>
      ask("/staff/sign-in", "sign_in.start", { email, password: secret }),
    accept: (url: string, name = "Mira") =>
      ask("/staff/sign-in", "sign_in.accept_invitation", {
        token: tokenOf(url),
        name,
        password,
        getsEmails: false,
      }),
    /** The value, for a call that has to work. */
    get: async <Value>(call: string, input: Json = {}, code?: string) => {
      const answer = await browser.call(call, input, code);
      if (!("ok" in answer)) throw new Error(JSON.stringify(answer));
      // SAFETY: The contract's own schema has just encoded it, and the test says which one it is.
      return answer.ok as Value;
    },
  };
  return browser;
}

type Browser = Omit<ReturnType<typeof browserAt>, "stolenAt">;

/** Connects an authenticator app, and gives a function that reads the newest code from it. */
export async function connectApp(browser: Browser) {
  const { address } = await browser.get<{ address: string }>("staff.connect_authenticator", {
    password,
  });
  await browser.get("staff.confirm_authenticator", { code: await codeFrom(address) });
  return () => codeFrom(address);
}

export const tokenOf = (url: string) => new URL(url).hash.slice(1);

/** A mail service that takes nothing today. */
const refuse = () => {
  throw Object.assign(new Error("No."), { code: "E_DAILY_LIMIT_EXCEEDED" });
};

/** A new site whose owner has signed in at `owner@birds.example`. */
export async function openStudio({ sendsEmails = true, losesEmails = false } = {}) {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  onTestFinished(() => void vi.useRealTimers());
  const definition = sendsEmails ? { ...site, email: { from: "hello@birds.example" } } : site;
  const modules = await openModules({
    definition,
    modules: [
      emailModule<never>(() => []),
      { id: "email-simulation", migrations: simulatedEmailMigrations },
      staffModule,
      shopModule,
    ],
    layer: (storage) =>
      staffLayer({
        storage,
        secret: Redacted.make("a secret that the site and Pakshi share"),
      }).pipe(
        Layer.provideMerge(emailServiceLayer),
        Layer.provideMerge(
          Layer.mergeAll(
            losesEmails ? cloudflareDelivery({ send: async () => refuse() }) : simulatedDelivery,
            staffAddressesServiceLayer,
            noFiles,
            Layer.succeed(Bucket, env.FILES),
          ),
        ),
      ),
    ...(losesEmails && { onFailedJob: () => undefined }),
  });
  const { context, run, during, serve, settle, rows, release, prepare, activate } = modules;
  const staff = [staffModule, shopModule, activityModule];
  const web = HttpRouter.toWebHandler(
    Layer.mergeAll(
      HttpRouter.add("POST", "/staff/sign-in", answerSignIn),
      HttpRouter.add("POST", "/staff/call", answerStaff([...staff, attentionModule(staff)])),
    ).pipe(Layer.provideMerge(Layer.succeedContext(context))),
    { disableLogger: true },
  );
  const serveRequest = serve(web.handler);
  /** As the Worker in front of the site's object asks it. */
  const answer = async (request: Request) => {
    const body = await request.text();
    return withMadeKeys((keys) => {
      const headers = new Headers(request.headers);
      headers.set(madeKeysHeader, keys);
      return serveRequest(new Request(request.url, { method: "POST", headers, body }));
    });
  };
  const openBrowser = ({ address = "203.0.113.5" } = {}) => browserAt(address, answer);

  const owner = openBrowser();
  /** What `pakshi owner` prints. */
  const linkFor = async (email: string, askedBy?: string) =>
    (await during(linkForOwner(email, askedBy))).url;
  await owner.accept(await linkFor("owner@birds.example"), "Olga");
  let app: Promise<() => Promise<string>> | undefined;
  /** The next code that the owner's authenticator app shows, because each works once. */
  const ownersCode = async () => {
    const read = await (app ??= connectApp(owner));
    vi.setSystemTime(Date.now() + 30_000);
    return read();
  };
  return {
    inObject: modules.inObject,
    owner,
    ownersCode,
    release,
    prepare,
    activate,
    site: definition,
    linkFor,
    /** What Pakshi Cloud asks once somebody was removed there. */
    removeOutside: async (emails: readonly string[]) => during(removeAddresses(emails)),
    openBrowser,
    settle,
    rows,
    emails: async () => {
      await settle();
      return run(simulatedEmails(0));
    },
    /** Invites somebody, who accepts in a browser of their own. */
    hire: async (role: string, name: string) => {
      const email = `${name.toLowerCase()}@birds.example`;
      const link = await owner.get<{ url: string }>(
        "staff.invite",
        { email, role },
        role === "owner" ? await ownersCode() : undefined,
      );
      const browser = openBrowser();
      await browser.accept(link.url, name);
      const { id } = await browser.get<{ id: string }>("staff.me");
      return { browser, email, id };
    },
  };
}
