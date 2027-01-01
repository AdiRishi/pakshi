import { type SiteDefinition, siteFormat } from "@repo/definition";
import type { Json, WireRefusal } from "@repo/definition/wire";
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
import type { activity, attention } from "@repo/kernel/contract";
import type { Output, StaffOperationsOf } from "@repo/module/contract";
import type { Answer } from "@repo/module/host";
import { Bucket, type ServicesOf } from "@repo/module/runtime";
import { codeFrom } from "@repo/testing/authenticator";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { assert, expect } from "vitest";

import type { own, team } from "../src/contract/index.ts";
import {
  answerSignIn,
  answerStaff,
  advanceOwnership,
  succession,
  inviteFirstOwner,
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

type StaffCall = StaffOperationsOf<typeof team | typeof own | typeof activity | typeof attention>;

export const refused = (code: WireRefusal["code"]) => ({
  refused: expect.objectContaining({ code }),
});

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
    notes: {
      made: "records",
      fields: { sightingId: { kind: "reference", to: "sightings" } },
      staffScope: "sightingId",
    },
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
  async function send(path: string, body: string | FormData, role?: string) {
    const response = await answer(
      new Request(new URL(path, origin), {
        method: "POST",
        headers: {
          "CF-Connecting-IP": address,
          Cookie: [...cookies].map((pair) => pair.join("=")).join("; "),
          Origin: origin,
          ...(role && { "Pakshi-Role": role }),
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
    preview: async (role: string, call: string) =>
      (await send("/staff/call", JSON.stringify({ call, input: {} }), role)).json<Answer>(),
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
    get: async <Name extends StaffCall["_tag"]>(call: Name, input: Json = {}, code?: string) => {
      const answer = await browser.call(call, input, code);
      if (!("ok" in answer)) throw new Error(JSON.stringify(answer));
      // SAFETY: The dispatcher encodes successful responses with the named operation's output schema.
      return answer.ok as Output<StaffCall, Name>;
    },
  };
  return browser;
}

type Browser = Omit<ReturnType<typeof browserAt>, "stolenAt">;

export async function connectApp(browser: Browser) {
  const { address, recoveryCodes } = await browser.get("staff.connect_authenticator", {
    password,
  });
  await browser.get("staff.confirm_authenticator", { code: await codeFrom(address) });
  return { read: () => codeFrom(address), recoveryCodes };
}

export const tokenOf = (url: string) => new URL(url).hash.slice(1);

/** The mail service refuses delivery to this address. */
const refuse = () => {
  throw Object.assign(new Error("No."), { code: "E_RECIPIENT_SUPPRESSED" });
};

const mail = emailModule<never>(() => []);
const staff = [staffModule, shopModule, activityModule, mail];
const notices = attentionModule<ServicesOf<(typeof staff)[number]>>(staff);

export async function openStaffSite({ sendsEmails = true, losesEmails = false } = {}) {
  const clock = { now: Date.now() };
  const definition = sendsEmails ? { ...site, email: { from: "hello@birds.example" } } : site;
  const modules = await openModules({
    definition,
    clock,
    modules: [
      mail,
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
  });
  return { modules, clock, definition };
}

export async function beforeSetup(options?: Parameters<typeof openStaffSite>[0]) {
  const { modules, clock, definition } = await openStaffSite(options);
  const { context, run, during, serve, settle } = modules;
  const web = HttpRouter.toWebHandler(
    Layer.mergeAll(
      HttpRouter.add("POST", "/staff/sign-in", answerSignIn),
      HttpRouter.add(
        "POST",
        "/staff/call",
        answerStaff(
          [...staff, notices],
          Effect.succeed("test"),
          Effect.succeed(() => "test"),
          Effect.succeed(null),
        ),
      ),
    ).pipe(Layer.provideMerge(Layer.succeedContext(context))),
    { disableLogger: true },
  );
  const serveRequest = serve(web.handler);
  /** As the Worker in front of the site's object asks it. */
  const answer = async (request: Request) => {
    const body = await request.arrayBuffer();
    return withMadeKeys((keys) => {
      const headers = new Headers(request.headers);
      headers.set(madeKeysHeader, keys);
      return serveRequest(new Request(request.url, { method: "POST", headers, body }));
    });
  };
  const openBrowser = ({ address = "203.0.113.5", cookies = new Map<string, string>() } = {}) =>
    browserAt(address, answer, cookies);

  const nominate = (email: string, replace: string | null = null, ownership?: number) =>
    during(
      inviteFirstOwner(
        { email, replace },
        ownership === undefined ? { kind: "standalone" } : { kind: "hosted", ownership },
      ),
    );
  return {
    modules,
    definition,
    clock,
    openBrowser,
    nominate,
    advance: (ownership: number) => during(advanceOwnership(ownership)),
    removeOutside: (emails: readonly string[]) => during(removeAddresses(emails)),
    emails: async () => {
      await settle();
      return run(simulatedEmails(0));
    },
  };
}

/** A new site whose owner has signed in at `owner@birds.example`. */
export async function openStudio(options?: Parameters<typeof openStaffSite>[0]) {
  const { modules, clock, definition, openBrowser, nominate, removeOutside, emails } =
    await beforeSetup(options);
  const { during, release, prepare, activate, settle } = modules;
  const owner = openBrowser();
  const invitation = await during(
    inviteFirstOwner({ email: "owner@birds.example", replace: null }, { kind: "local" }),
  );
  assert(invitation.status === "handoff");
  expect(await owner.accept(invitation.url, "Olga")).toEqual({ ok: null });
  // Recovery codes let each owner approve several changes without moving Better Auth's global clock.
  let codes: string[] | undefined;
  const ownersCode = async () => {
    codes ??= [...(await connectApp(owner)).recoveryCodes];
    const code = codes.pop();
    assert.isDefined(code);
    return code;
  };
  return {
    clock,
    owner,
    ownersCode,
    succession: (request: Parameters<typeof succession>[0]) => during(succession(request)),
    advance: (ownership: number) => during(advanceOwnership(ownership)),
    release,
    prepare,
    activate,
    site: definition,
    nominate,
    removeOutside,
    openBrowser,
    settle,
    queue: modules.queue,
    emails,
    /** Invites somebody, who accepts in a browser of their own. */
    hire: async (role: string, name: string) => {
      const email = `${name.toLowerCase()}@birds.example`;
      const link = await owner.get(
        "staff.invite",
        { email, role },
        role === "owner" ? await ownersCode() : undefined,
      );
      const browser = openBrowser();
      expect(await browser.accept(link.url, name)).toEqual({ ok: null });
      const { id } = await browser.get("staff.me");
      return { browser, email, id };
    },
  };
}
