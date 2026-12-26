import { type SiteDefinition, siteFormat } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { env, exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { rows } from "../support/database.ts";
import { openDeployer } from "./deployer.ts";

const asha = "asha@home.example";
const definition: SiteDefinition = {
  format: siteFormat,
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: { courses: { made: "content", fields: {} } },
  pages: {},
  email: { from: "hello@site.example" },
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  secrets: [],
  handlers: {
    events: ["account.created", "account.deleted", "access.started", "access.ended"].map(
      (event) => ({ event, name: "Hear it" }),
    ),
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
};

const cookies = new Map<string, string>();
/** What a browser on the site asks for under `/pakshi/`. */
async function visit(path: string, form?: Record<string, string>) {
  const headers = new Headers({
    Cookie: [...cookies].map((pair) => pair.join("=")).join("; "),
    Origin: "https://site.example",
  });
  const request = new Request(`https://site.example/pakshi${path}`, {
    method: form ? "POST" : "GET",
    headers,
    redirect: "manual",
    ...(form && { body: new URLSearchParams(form) }),
  });
  const answer = await exports.default({ props: { door: "site", release: 1 } }).fetch(request);
  for (const cookie of answer.headers.getSetCookie()) {
    const [name = "", value = ""] = cookie.split(";")[0]?.split("=") ?? [];
    cookies.set(name, value);
  }
  return answer;
}

/** What the site's own code asks for the visitor who signed in, or for the business. */
async function ask(call: string, input: Json, actor = "business") {
  const session = cookies.get("__Host-pakshi-session") ?? null;
  const visitor = { session, guest: null, preview: null, address: null };
  const message = {
    call,
    input,
    visitor,
    extension: null,
    run: null,
    pressedBy: null,
    actor,
  };
  const answer = await exports
    .default({ props: { door: "site", release: 1 } })
    .fetch(new Request("https://runtime/call", { method: "POST", body: JSON.stringify(message) }));
  return answer.json<{ ok: { id: string } & boolean }>();
}

const heard = async () => (await env.SITE.fetch("https://site/seen")).json<string[]>();

it("carries an account from its first code to its last event", async () => {
  const deployer = await openDeployer();
  const settle = () => deployer.post("/simulation/settle", "");
  const emails = async () =>
    (await deployer.get("/simulation/emails?skip=0")).json<readonly { readonly text: string }[]>();
  const prepared = await deployer.post("/deploy/prepare", JSON.stringify(definition));
  await deployer.post("/deploy/activate", await prepared.text());

  await visit("/sign-in", { email: asha, returnTo: "/courses" });
  const code = await vi.waitFor(async () => {
    await settle();
    const [email] = await emails();
    return /\d{4} \d{4}/u.exec(email?.text ?? "")?.[0] ?? "";
  });
  const signedIn = await visit("/sign-in/code", { email: asha, returnTo: "/courses", code });
  expect(signedIn.headers.get("Location")).toBe("https://site.example/courses");
  const { ok: account } = await ask("accounts.current", {}, "visitor");
  expect(account).toMatchObject({ email: asha });

  const yoga = { collection: "courses", id: "yoga" };
  expect(await ask("access.has", yoga, "visitor")).toEqual({ ok: false });
  const until = { $date: new Date(Date.now() + 86_400_000).toISOString() };
  const gift = { accountId: account.id, opens: { courses: "yoga" }, until };
  expect(await ask("access.give", gift, "visitor")).toMatchObject({ refused: { code: "invalid" } });
  // The client of a page has none of these, and the Runtime doesn't trust it.
  const [everybody, email] = [{ search: null }, { to: asha, subject: "x", parts: [{ text: "x" }] }];
  for (const [call, input] of [
    ["accounts.get", { by: { email: asha } }],
    ["accounts.page", everybody],
    ["accounts.add", { person: { email: asha }, invite: null }],
    ["accounts.update", { id: account.id, changes: {} }],
    ["email.send", email],
  ] as const)
    expect(await ask(call, input, "visitor")).toMatchObject({
      refused: { message: `A visitor can't ask for ${call}.` },
    });
  const other = { ...yoga, accountId: "somebody-else" };
  expect(await ask("access.has", other, "visitor")).toMatchObject({ refused: { code: "invalid" } });
  await ask("access.give", gift);
  expect(await ask("access.has", yoga, "visitor")).toEqual({ ok: true });
  await vi.waitFor(async () => {
    await settle();
    expect(await heard()).toEqual([
      "event:account.created:Hear it",
      "event:access.started:Hear it",
    ]);
  });
  await deployer.post("/simulation/advance", JSON.stringify({ to: Date.now() + 2 * 86_400_000 }));
  expect(await ask("access.has", yoga, "visitor")).toEqual({ ok: false });
  expect((await heard()).slice(2)).toEqual(["event:access.ended:Hear it"]);

  await ask("access.give", { accountId: account.id, opens: { courses: "all" }, until: null });
  // Two days later, the account can only be deleted after a fresh sign-in.
  const old = cookies.get("__Host-pakshi-session");
  await visit("/account/delete", {});
  // This time with a link that the command line makes.
  const linked = await deployer.post("/deploy/sign-in", JSON.stringify({ email: asha }));
  const { url } = await linked.json<{ url: string }>();
  expect(url).toContain("https://site.example/pakshi/sign-in/link?");
  await visit("/sign-in/code", Object.fromEntries(new URL(url).searchParams));
  expect(cookies.get("__Host-pakshi-session")).not.toBe(old);
  await visit("/account/delete", {});
  expect(await ask("accounts.current", {}, "visitor")).toEqual({ ok: null });
  await vi.waitFor(async () => {
    await settle();
    expect((await heard()).at(-1)).toBe("event:account.deleted:Hear it");
  });

  // The tables of Cloudflare itself and of the word index can't be read like the others.
  const tables = await rows(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%simulated%'
      AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'passage_word%'`,
  );
  const holding = [];
  for (const { name } of tables) {
    const everything = JSON.stringify(await rows(`SELECT * FROM "${name}"`));
    if (everything.includes(account.id) || everything.includes(asha)) holding.push(name);
  }
  // Staff still see that somebody made a link and deleted an account, and no longer whose.
  // A backup from before must not bring the person back, so their ID stays.
  expect(holding).toEqual(["pakshi_activity", "accounts_erased"]);
  expect(JSON.stringify(await rows("SELECT * FROM pakshi_activity"))).not.toContain(asha);
}, 40_000);
