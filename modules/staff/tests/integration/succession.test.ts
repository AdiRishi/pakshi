import type { Succession } from "@repo/definition/deployment-api";
import { codeFrom } from "@repo/testing/authenticator";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

import { connectApp, openStudio, password, refused, tokenOf } from "../studio.ts";

const old = "owner@birds.example";
const next = "maya@birds.example";

async function request(
  site: Awaited<ReturnType<typeof openStudio>>,
  displaced: string | null = old,
) {
  const id = crypto.randomUUID();
  const decide = (decision: (typeof Succession.Type)["decision"]) =>
    site.succession({ id, ownership: 0, decision });
  const initial = await decide({ kind: "request", email: next, displaced });
  assert(initial.state === "pending");
  expect(initial.contacts).toContain(old);
  const result = await decide({ kind: "invite", previous: null });
  assert(result.state === "pending" && result.invitation && "url" in result.invitation);
  const { url, id: invitation } = result.invitation;
  const token = tokenOf(url);
  const finish = () => decide({ kind: "finish", invitation });
  return { id, decide, token, url, finish };
}

async function enroll(browser: Awaited<ReturnType<typeof openStudio>>["owner"], token: string) {
  const prepared = await browser.signIn("sign_in.prepare_successor", {
    name: "Maya",
    password,
    token,
  });
  assert("ok" in prepared);
  const { address, enrollment, recoveryCodes } = Schema.decodeUnknownSync(
    Schema.Struct({
      address: Schema.String,
      enrollment: Schema.String,
      recoveryCodes: Schema.Array(Schema.String),
    }),
  )(prepared.ok);
  const confirm = (code: string) =>
    browser.signIn("sign_in.confirm_successor", { token, enrollment, code });
  return { confirm, address, recoveryCodes };
}

it("revokes an accepted successor during cleanup before they have a staff account", async () => {
  const site = await openStudio();
  const { token, finish } = await request(site);
  const browser = site.openBrowser();
  const { confirm, address } = await enroll(browser, token);
  expect(await confirm(await codeFrom(address))).toEqual({ ok: null });
  expect(await site.removeOutside([" Maya@Birds.example "])).toMatchObject({
    removed: [],
    hasOwner: true,
  });
  await expect(finish()).rejects.toThrow(/request has changed/u);
  expect(await site.owner.get("staff.me")).toMatchObject({ email: old });
  expect(await browser.start(next)).toEqual(refused("invalid"));
});

it("stops a pending grant to a blocked mailbox without removing other addresses", async () => {
  const site = await openStudio();
  const maya = await site.hire("manager", "Maya");
  const { token } = await request(site);
  expect(await site.removeOutside(["maya+desk@birds.example"])).toMatchObject({
    removed: [],
    staying: [{ email: next, why: "mailbox" }],
  });
  expect(await maya.browser.get("staff.me")).toMatchObject({ role: { id: "manager" } });
  expect(await site.openBrowser().signIn("sign_in.read_succession", { token })).toEqual(
    refused("not_found"),
  );
});

it("requires confirmed enrollment and one final decision before replacing only the displaced owner", async () => {
  const site = await openStudio({ sendsEmails: false });
  const { owner, hire, openBrowser } = site;
  const colleague = await hire("owner", "Lee");
  const link = await owner.get("staff.invite", { email: "a@birds.example", role: "manager" });
  const app = await connectApp(colleague.browser);
  const reset = await colleague.browser.get(
    "staff.make_password_link",
    { id: (await owner.get("staff.me")).id },
    app.recoveryCodes[0],
  );
  const { token, finish, url } = await request(site);
  const browser = openBrowser();
  expect(await browser.accept(url)).toEqual(refused("not_found"));
  expect(await browser.signIn("sign_in.read_succession", { token })).toEqual({
    ok: { email: next, existing: false },
  });
  expect(await browser.call("staff.me")).toEqual(refused("signed_out"));
  const { confirm, address, recoveryCodes } = await enroll(browser, token);
  expect(await confirm("wrong")).toEqual(refused("invalid"));
  await expect(finish()).rejects.toThrow(/request has changed/u);
  const code = await codeFrom(address);
  expect(await Promise.all([confirm(code), confirm(code)])).toEqual(
    expect.arrayContaining([{ ok: null }, refused("not_found")]),
  );
  expect(await browser.start(next)).toEqual(refused("invalid"));
  const receipt = await finish();
  expect(receipt).toMatchObject({ state: "completed" });
  expect(await finish()).toEqual(receipt);
  expect(await owner.call("staff.me")).toEqual(refused("signed_out"));
  expect(await browser.accept(link.url)).toEqual(refused("not_found"));
  expect(await browser.signIn("sign_in.read_password_link", { token: tokenOf(reset.url) })).toEqual(
    refused("not_found"),
  );
  expect(await colleague.browser.get("staff.me")).toMatchObject({ id: colleague.id });
  expect(await browser.start(next)).toEqual({ ok: { needsCode: true } });
  const backup = recoveryCodes[0];
  assert(backup);
  expect(await browser.signIn("sign_in.finish", { code: backup })).toEqual({ ok: null });
  expect(await browser.get("staff.me")).toMatchObject({
    email: next,
    hasAuthenticator: true,
    role: { id: "owner" },
  });
  const other = openBrowser();
  await other.start(next);
  expect(await other.signIn("sign_in.finish", { code: backup })).toEqual(refused("invalid"));
});

it("promotes only the named staff identity and ends earlier sessions", async () => {
  const site = await openStudio();
  const maya = await site.hire("manager", "Maya");
  const { token, finish } = await request(site);
  const accept = (browser: typeof maya.browser) =>
    browser.signIn("sign_in.accept_succession", { token });
  expect(await accept(site.owner)).toEqual(refused("not_found"));
  const browser = site.openBrowser();
  await browser.start(next);
  expect(await accept(browser)).toEqual({ ok: null });
  expect(await browser.get("staff.me")).toMatchObject({ role: { id: "manager" } });
  expect(await finish()).toMatchObject({ state: "completed", member: maya.id });
  for (const one of [browser, maya.browser])
    expect(await one.call("staff.me")).toEqual(refused("signed_out"));
  await browser.start(next);
  expect(await browser.get("staff.me")).toMatchObject({ id: maya.id, role: { id: "owner" } });
});

it("freezes an open invitation on the owner's objection and refuses cancellation as a way around it", async () => {
  const site = await openStudio();
  const { id, token, decide, finish } = await request(site);
  expect((await site.owner.get("staff.list")).succession).toEqual({
    id,
    email: next,
    frozen: false,
  });
  await site.owner.get("staff.object_to_succession", { id });
  await site.removeOutside([next]);
  expect(await decide({ kind: "cancel" })).toEqual({ state: "frozen" });
  expect(await finish()).toEqual({ state: "frozen" });
  expect(await site.openBrowser().signIn("sign_in.read_succession", { token })).toEqual(
    refused("not_found"),
  );
});

it("keeps the offboarded owner's contact until transfer and never reopens setup", async () => {
  const site = await openStudio();
  await site.removeOutside([old]);
  const { token } = await request(site, null);
  const read = () => site.openBrowser().signIn("sign_in.read_succession", { token });
  await site.advance(0);
  expect(await read()).toHaveProperty("ok");
  await site.advance(1);
  expect(await read()).toEqual(refused("not_found"));
  expect(await site.nominate(next, null, 1)).toEqual({ status: "initialized" });
});

it("expires a rotated link after one hour and never accepts a cancelled invitation", async () => {
  const site = await openStudio();
  const { decide, token } = await request(site);
  const pending = await decide({ kind: "read" });
  assert(pending.state === "pending" && pending.invitation);
  const read = (token: string) => site.openBrowser().signIn("sign_in.read_succession", { token });
  const next = await decide({ kind: "invite", previous: pending.invitation.id });
  assert(next.state === "pending" && next.invitation && "url" in next.invitation);
  expect(await read(token)).toEqual(refused("not_found"));
  const fresh = tokenOf(next.invitation.url);
  site.clock.now += 3_599_999;
  expect(await read(fresh)).toHaveProperty("ok");
  site.clock.now += 1;
  expect(await read(fresh)).toEqual(refused("not_found"));
  const again = await decide({ kind: "invite", previous: null });
  assert(again.state === "pending" && again.invitation && "url" in again.invitation);
  expect(await decide({ kind: "cancel" })).toEqual({ state: "absent" });
  expect(await read(tokenOf(again.invitation.url))).toEqual(refused("not_found"));
});

it("does not promote an accepted staff member after their sign-in ends", async () => {
  const site = await openStudio();
  const maya = await site.hire("manager", "Maya");
  const { token, finish } = await request(site);
  const browser = site.openBrowser();
  await browser.start(next);
  expect(await browser.signIn("sign_in.accept_succession", { token })).toEqual({ ok: null });
  await browser.get("staff.sign_out");
  await expect(finish()).rejects.toThrow(/request has changed/u);
  expect(await maya.browser.get("staff.me")).toMatchObject({ role: { id: "manager" } });
  expect(await site.owner.get("staff.me")).toMatchObject({ role: { id: "owner" } });
});

it("honors a retried hosting objection even if enrollment was in progress", async () => {
  const site = await openStudio();
  const { token, decide, finish } = await request(site);
  const { confirm, address } = await enroll(site.openBrowser(), token);
  expect(await decide({ kind: "object" })).toEqual({ state: "frozen" });
  expect(await decide({ kind: "object" })).toEqual({ state: "frozen" });
  expect(await confirm(await codeFrom(address))).toEqual(refused("not_found"));
  expect(await finish()).toEqual({ state: "frozen" });
  expect(await site.owner.get("staff.me")).toMatchObject({ email: old });
});
