import { assert, expect, it, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import {
  askAsSite,
  handlersSeen,
  onSite,
  openAsOwner,
  openSite,
  siteOf,
} from "../support/studio.ts";

const email = "asha@home.example";
const school = siteOf({
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  collections: { lessons: { made: "content", fields: {} } },
  email: { from: "tutor@site.example", provider: "site" },
  payments: { currencies: { GBP: "stripe" } },
});
const inbox = "/simulation/emails?skip=0";
const origin = "https://site.example";

async function signIn() {
  const host = await openDeployer();
  const messages = async () => (await host.get(inbox)).json<{ to: string; text: string }[]>();
  const fields = { email, returnTo: "/classes" };
  await onSite("/pakshi/sign-in", {
    method: "POST",
    redirect: "manual",
    headers: { Origin: origin },
    body: new URLSearchParams(fields),
  });
  const code = await vi.waitFor(
    async () => {
      const letter = (await messages()).find((one) => one.to === email);
      const found = /\d{4} \d{4}/u.exec(letter?.text ?? "");
      assert.isNotNull(found);
      return found[0];
    },
    { timeout: 8000 },
  );
  const signedIn = await onSite("/pakshi/sign-in/code", {
    method: "POST",
    redirect: "manual",
    headers: { Origin: origin },
    body: new URLSearchParams({ ...fields, code }),
  });
  const session = /pakshi-session=([^;]+)/u.exec(signedIn.headers.get("Set-Cookie") ?? "")?.[1];
  assert.isDefined(session);
  return { session, messages };
}

it("lets a student pay for access and get a receipt through the preview inbox", async () => {
  await openSite(school);
  const { session, messages } = await signIn();
  const lesson = { collection: "lessons", id: "glazing" };
  const hasAccess = async () => (await askAsSite("access.has", lesson, null, session)).json();
  expect(await hasAccess()).toEqual({ ok: false });
  const sale = await askAsSite(
    "payments.start",
    {
      title: "Glazing class",
      amount: { $money: [2500, "GBP"] },
      returnTo: "/booked",
      cameFrom: "/classes",
      buyer: { name: null, email: null, place: null },
      opens: { lessons: "glazing" },
      taxCode: null,
      times: null,
      metadata: {},
      creates: null,
      until: null,
      every: null,
      first: null,
      for: null,
      once: null,
    },
    null,
    session,
  );
  const { ok } = await sale.json<{ ok?: { id: string; url: string } }>();
  assert.isDefined(ok);
  const headers = { Origin: origin, Cookie: `__Host-pakshi-session=${session}` };
  const path = new URL(ok.url).pathname;
  const page = await (await onSite(path, { headers })).text();
  const answers = new URLSearchParams();
  for (const [, name, value] of page.matchAll(/name="(at|seen)" value="([^"]*)"/gu))
    if (name && value) answers.set(name, value.replaceAll("&quot;", '"'));
  const next = await onSite(path, { method: "POST", headers, body: answers });
  const bank = /\/pakshi\/pretend\/[\da-f-]+/u.exec(await next.text())?.[0];
  assert.isDefined(bank);
  expect(await (await onSite(bank, { headers })).text()).toContain("Glazing class");
  const paid = await onSite(bank, {
    method: "POST",
    redirect: "manual",
    headers,
    body: new URLSearchParams({ way: "pay" }),
  });
  const back = paid.headers.get("Location");
  assert.isNotNull(back);
  const returned = await onSite(new URL(back).pathname, { headers, redirect: "manual" });
  expect(returned.headers.get("Location")).toContain("/booked");
  await vi.waitFor(
    async () => {
      expect(await messages()).toContainEqual(
        expect.objectContaining({ to: email, text: expect.stringContaining("Glazing class") }),
      );
    },
    { timeout: 8000 },
  );
  expect(await hasAccess()).toEqual({ ok: true });
  const owner = await openAsOwner();
  expect(await owner.call("money.payment", { id: ok.id })).toMatchObject({
    standing: "paid",
    amount: { $money: [2500, "GBP"] },
  });
  expect(await handlersSeen()).not.toContain("provider:email.send");
});

it("runs the site's event handlers without sending webhooks to a configured receiver", async () => {
  await openSite({
    ...school,
    webhooks: { crm: { events: ["account.created"] } },
    handlers: { ...school.handlers, events: [{ event: "account.created", name: "Welcome" }] },
  });
  const owner = await openAsOwner();
  await owner.call("receivers.set_address", { name: "crm", address: "https://crm.example/hooks" });
  await owner.call("accounts.create", { person: { email }, invite: false });
  await vi.waitFor(
    async () => {
      expect(await handlersSeen()).toContain("event:account.created:Welcome");
      expect(await owner.call("receivers.list", {})).toMatchObject([
        { waiting: 0, lastTakenAt: expect.any(Number) },
      ]);
    },
    { timeout: 8000 },
  );
  expect(await handlersSeen()).not.toContain("provider:webhooks.crm");
});

it("keeps the inbox private and leaves development shortcuts unavailable even to the host", async () => {
  await openSite(school);
  const host = await openDeployer();
  const studio = await openAsOwner();
  expect((await host.get(inbox)).status).toBe(200);
  expect((await studio.get(inbox)).status).toBe(404);
  expect((await onSite(inbox)).status).toBe(404);
  expect((await onSite("/pakshi/emails")).status).toBe(404);
  expect((await studio.get("/simulation/studio", "http://127.0.0.1:8787")).status).toBe(404);
  for (const action of ["sign-in", "pay", "refund", "advance", "settle", "run-job"])
    expect((await host.post(`/simulation/${action}`, "{}")).status).toBe(404);
});

it("reopens the reviewer's own Studio without changing their password", async () => {
  await openSite(school);
  const reviewer = await openAsOwner("Olga");
  const { post } = await openDeployer();
  const response = await post(
    "/deploy/preview-studio",
    JSON.stringify({ email: "olga@site.example" }),
  );
  expect(await response.json()).toEqual({ url: "https://studio.example/studio/" });
  expect(await reviewer.call("staff.me", {})).toMatchObject({ email: "olga@site.example" });
});

it("refuses production owner setup in a preview", async () => {
  await openSite(school);
  const { post } = await openDeployer();
  for (const hosted of [null, { studio: "https://studio.example", ownership: 0 }]) {
    const result = await post(
      "/deploy/first-owner",
      JSON.stringify({ email, hosted, replace: null }),
    );
    expect(result.status).toBe(422);
  }
});

it("opens a new restricted preview without granting its invited owner any branches", async () => {
  await openSite(
    siteOf({
      collections: {
        branches: { made: "records", fields: { name: { kind: "text" } } },
        visits: {
          made: "records",
          fields: { branch: { kind: "reference", to: "branches" } },
          staffScope: "branch",
        },
      },
    }),
  );
  const owner = await openAsOwner();
  const { id } = await owner.call("staff.me", {});
  expect(await owner.call("staff.assignments", { id })).toMatchObject({
    assignments: [],
    directories: [{ directory: "branches", collections: ["visits"] }],
  });
});
