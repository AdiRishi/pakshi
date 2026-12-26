import type { SiteDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import {
  cloudflareDelivery,
  emailLayer,
  emailModule,
  simulatedDelivery,
  simulatedEmailMigrations,
  simulatedEmails,
} from "@repo/email/runtime";
import type { Answer } from "@repo/module/host";
import { openModules } from "@repo/testing/modules";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import type { Role } from "../src/contract/roles.ts";
import {
  answerSignIn,
  answerStaff,
  linkForOwner,
  staffAddressesServiceLayer,
  staffLayer,
  staffModule,
} from "../src/runtime.ts";
import { shopLayer, shopModule } from "./shop.ts";

export const password = "correct horse battery";

const origin = "https://studio.example";
const site: SiteDefinition = {
  format: 1,
  name: "Rare birds",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

/** Somebody's browser. It keeps cookies and sends what a real one sends. */
function browserAt(address: string, answer: (request: Request) => Promise<Response>) {
  const cookies = new Map<string, string>();

  async function send(
    path: string,
    body: string | FormData,
    headers: Record<string, string> = { Origin: origin, "Sec-Fetch-Site": "same-origin" },
  ) {
    const response = await answer(
      new Request(new URL(path, origin), {
        method: "POST",
        headers: {
          "CF-Connecting-IP": address,
          Cookie: [...cookies].map((pair) => pair.join("=")).join("; "),
          ...headers,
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
  const ask = async (path: string, call: string, input: Json) =>
    (await send(path, JSON.stringify({ call, input }))).json<Answer>();

  const browser = {
    send,
    /** Asks as whoever is signed in. */
    call: (call: string, input: Json = {}) => ask("/staff/call", call, input),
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
    get: async <Value>(call: string, input: Json = {}) => {
      const answer = await browser.call(call, input);
      if (!("ok" in answer)) throw new Error(JSON.stringify(answer));
      // SAFETY: The contract's own schema has just encoded it, and the test says which one it is.
      return answer.ok as Value;
    },
  };
  return browser;
}

export const tokenOf = (url: string) => new URL(url).hash.slice(1);

/** A mail service that takes nothing today. */
const refuse = () => {
  throw Object.assign(new Error("No."), { code: "E_DAILY_LIMIT_EXCEEDED" });
};

/** A new site whose owner has signed in at `owner@birds.example`. */
export async function openStudio({ sendsEmails = true, losesEmails = false } = {}) {
  const { context, run, during, serve, settle, rows } = await openModules({
    definition: sendsEmails ? { ...site, email: { from: "hello@birds.example" } } : site,
    modules: [
      { ...emailModule, migrations: [...emailModule.migrations, ...simulatedEmailMigrations] },
      staffModule,
      shopModule,
    ],
    layer: (storage) =>
      Layer.mergeAll(
        shopLayer,
        staffLayer({
          storage,
          secret: Redacted.make("a secret that the site and Pakshi share"),
        }),
      ).pipe(
        Layer.provideMerge(emailLayer),
        Layer.provideMerge(
          Layer.merge(
            losesEmails ? cloudflareDelivery({ send: async () => refuse() }) : simulatedDelivery,
            staffAddressesServiceLayer,
          ),
        ),
      ),
    ...(losesEmails && { onFailedJob: () => undefined }),
  });
  const web = HttpRouter.toWebHandler(
    Layer.mergeAll(
      HttpRouter.add("POST", "/staff/sign-in", answerSignIn),
      HttpRouter.add(
        "POST",
        "/staff/call",
        answerStaff([staffModule.staff!, shopModule.staff!], []),
      ),
    ).pipe(Layer.provideMerge(Layer.succeedContext(context))),
    { disableLogger: true },
  );
  const answer = serve(web.handler);
  const openBrowser = ({ address = "203.0.113.5" } = {}) => browserAt(address, answer);

  const owner = openBrowser();
  /** What `pakshi owner` prints. */
  const linkFor = async (email: string) => (await during(linkForOwner(origin, email))).url;
  await owner.accept(await linkFor("owner@birds.example"), "Olga");
  return {
    owner,
    linkFor,
    openBrowser,
    settle,
    rows,
    emails: async () => {
      await settle();
      return run(simulatedEmails(0));
    },
    /** Invites somebody, who accepts in a browser of their own. */
    hire: async (role: Role, name: string) => {
      const email = `${name.toLowerCase()}@birds.example`;
      const link = await owner.get<{ url: string }>("staff.invite", { email, role });
      const browser = openBrowser();
      await browser.accept(link.url, name);
      const { id } = await browser.get<{ id: string }>("staff.me");
      return { browser, email, id };
    },
  };
}
