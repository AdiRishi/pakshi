import type { Json } from "@repo/definition";
import { emailModule, simulatedEmailMigrations, simulatedEmails } from "@repo/email/runtime";
import {
  jobMigrations,
  limitsModule,
  migrate,
  releaseMigrations,
  type Answer,
} from "@repo/runtime/host";
import { exports } from "cloudflare:workers";
import * as Effect from "effect/Effect";

import type { Role } from "../src/contract/roles.ts";
import { linkForOwner, staffModule } from "../src/runtime/index.ts";
import { context, origin as withEmail } from "./worker.ts";

export const password = "correct horse battery";

interface Place {
  readonly address?: string;
  readonly origin?: string;
}

/** Somebody's browser. It keeps cookies and sends what a real one sends. */
export function openBrowser({ address = "203.0.113.5", origin = withEmail }: Place = {}) {
  const cookies = new Map<string, string>();

  async function send(
    path: string,
    body: string | FormData,
    headers: Record<string, string> = { Origin: origin, "Sec-Fetch-Site": "same-origin" },
  ) {
    const response = await exports.default.fetch(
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

/** A new site whose owner has signed in at `owner@birds.example`. */
export async function openStudio({ origin = withEmail }: Pick<Place, "origin"> = {}) {
  const run = Effect.runPromiseWith(context);
  await run(
    migrate([
      { module: "releases", migrations: releaseMigrations },
      { module: "jobs", migrations: jobMigrations },
      { module: "limits", migrations: limitsModule.migrations },
      { module: "email", migrations: [...emailModule.migrations, ...simulatedEmailMigrations] },
      { module: "staff", migrations: staffModule.migrations },
    ]),
  );
  const owner = openBrowser({ origin });
  const { url } = await run(linkForOwner(origin, "owner@birds.example"));
  await owner.accept(url, "Olga");
  return {
    owner,
    emails: () => run(simulatedEmails(0)),
    /** Invites somebody, who accepts in a browser of their own. */
    hire: async (role: Role, name: string) => {
      const email = `${name.toLowerCase()}@birds.example`;
      const link = await owner.get<{ url: string }>("staff.invite", { email, role });
      const browser = openBrowser({ origin });
      await browser.accept(link.url, name);
      const { id } = await browser.get<{ id: string }>("staff.me");
      return { browser, email, id };
    },
  };
}
