import { assert, expect, it } from "vitest";

import {
  advanceTo,
  askAsSite,
  handlersSeen,
  openAsOwner,
  openSite,
  settle,
  siteOf,
} from "../support/studio.ts";
import { openVisitor } from "../support/visitor.ts";
import { openDeployer } from "./deployer.ts";

const asha = "asha@home.example";
const yoga = { collection: "courses", id: "yoga" };
const day = 86_400_000;

async function signIn() {
  await openSite(
    siteOf({
      collections: { courses: { made: "content", fields: {} } },
      accounts: { join: "anyone", signInWith: ["email"], fields: {} },
      handlers: {
        events: ["account.created", "account.deleted", "access.started", "access.ended"].map(
          (event) => ({ event, name: "Hear it" }),
        ),
        jobs: [],
        actions: [],
        reports: [],
        workflows: [],
      },
    }),
  );
  const visitor = openVisitor();
  const signedIn = await visitor.visit(
    "/sign-in/code",
    await visitor.requestCode(asha, "/courses"),
  );
  expect(signedIn.headers.get("Location")).toBe("https://site.example/courses");
  const session = visitor.session();
  assert.isDefined(session);
  const current = await askAsSite("accounts.current", {}, null, session);
  const { ok } = await current.json<{ ok: { id: string; email: string } }>();
  expect(ok).toMatchObject({ email: asha });
  return { visitor, session, accountId: ok.id };
}

it("lets a signed-in visitor check their own access but refuses business operations", async () => {
  const { session, accountId } = await signIn();
  const gift = { accountId, opens: { courses: "yoga" }, until: null };
  for (const [call, input] of [
    ["access.give", gift],
    ["access.has", { ...yoga, accountId: "somebody-else" }],
    ["accounts.get", { by: { email: asha } }],
    ["accounts.page", { search: null }],
    ["accounts.add", { person: { email: asha }, invite: null }],
    ["accounts.update", { id: accountId, changes: {} }],
    ["email.send", { to: asha, subject: "x", parts: [{ text: "x" }] }],
  ] as const) {
    const result = await askAsSite(call, input, null, session);
    expect(await result.json()).toMatchObject({ refused: { code: "invalid" } });
  }
  const access = await askAsSite("access.has", yoga, null, session);
  expect(await access.json()).toEqual({ ok: false });
});

it("ends the visitor’s course access and notifies the site at expiry", async () => {
  const { session, accountId } = await signIn();
  const access = async () => (await askAsSite("access.has", yoga, null, session)).json();
  expect(await access()).toEqual({ ok: false });
  const until = { $date: new Date(Date.now() + day).toISOString() };
  await askAsSite("access.give", { accountId, opens: { courses: "yoga" }, until }, null);
  expect(await access()).toEqual({ ok: true });
  await settle();
  expect(await handlersSeen()).toEqual([
    "event:account.created:Hear it",
    "event:access.started:Hear it",
  ]);
  await advanceTo(Date.now() + 2 * day);
  expect(await access()).toEqual({ ok: false });
  expect(await handlersSeen()).toEqual([
    "event:account.created:Hear it",
    "event:access.started:Hear it",
    "event:access.ended:Hear it",
  ]);
});

it("requires a fresh sign-in to erase an account and records the deletion for restores", async () => {
  const { visitor, session, accountId } = await signIn();
  await askAsSite("access.give", { accountId, opens: { courses: "all" }, until: null }, null);
  await advanceTo(Date.now() + 2 * day);
  await visitor.visit("/account/delete", {});
  const lookup = async () =>
    (await askAsSite("accounts.get", { by: { email: asha } }, null)).json();
  expect(await lookup()).toMatchObject({ ok: { id: accountId } });
  const deployer = await openDeployer();
  const linked = await deployer.post("/deploy/sign-in", JSON.stringify({ email: asha }));
  const { url } = await linked.json<{ url: string }>();
  expect(url).toContain("https://site.example/pakshi/sign-in/link?");
  await visitor.visit("/sign-in/code", Object.fromEntries(new URL(url).searchParams));
  const fresh = visitor.session();
  assert.isDefined(fresh);
  expect(fresh).not.toBe(session);
  await visitor.visit("/account/delete", {});
  await settle();
  expect(await lookup()).toEqual({ ok: null });
  for (const key of [fresh, session]) {
    const current = await askAsSite("accounts.current", {}, null, key);
    expect(await current.json()).toEqual({ ok: null });
  }
  expect((await handlersSeen()).at(-1)).toBe("event:account.deleted:Hear it");
  const erased = await deployer.get("/deploy/backup/erased");
  expect(await erased.json()).toMatchObject({ accounts: [accountId] });
  const owner = await openAsOwner();
  const log = await owner.call("activity.list", { search: null, cursor: null });
  expect(log.items.length).toBeGreaterThan(0);
  expect(JSON.stringify(log.items)).not.toContain(asha);
});
