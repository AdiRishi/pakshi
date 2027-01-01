import { type Succession, SuccessionResult } from "@repo/definition/deployment-api";
import { codeFrom } from "@repo/testing/authenticator";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

import { applyRestoreRules, openDeployer } from "../integration/deployer.ts";
import { openAsOwner, openSite, openStudio, siteOf, studioAddress } from "../support/studio.ts";

const email = "successor@site.example";
const path = "/deploy/studio-succession";

async function setup() {
  await openSite(siteOf({}));
  const host = await openDeployer();
  const id = crypto.randomUUID();
  const payload = (decision: (typeof Succession.Type)["decision"], studio = studioAddress) =>
    JSON.stringify({ studio, request: { id, ownership: 0, decision } });
  const request = payload({ kind: "request", email, displaced: "olga@site.example" });
  const act = async (decision: (typeof Succession.Type)["decision"]) => {
    const result = await host.post(path, payload(decision));
    return Schema.decodeUnknownSync(SuccessionResult)(await result.json());
  };
  return { host, act, request, payload };
}

it("allows only the live host to open a claim and clears the invitation on restore", async () => {
  const { host, act, request, payload } = await setup();
  expect((await host.post(path, request)).status).toBe(422);
  await openAsOwner();
  expect(
    (await host.post(path, payload({ kind: "read" }, "https://elsewhere.example"))).status,
  ).toBe(422);
  for (const purpose of ["backup", "import", "restore", "erasures"] as const) {
    const scoped = await openDeployer(studioAddress, purpose);
    expect((await scoped.post(path, request)).status).toBe(404);
  }
  expect((await host.post(path, request)).status).toBe(200);
  const result = await act({ kind: "invite", previous: null });
  assert(result.state === "pending" && result.invitation?.url);
  const token = new URL(result.invitation.url).hash.slice(1);
  const browser = openStudio();
  expect(await browser.signIn("sign_in.read_succession", { token })).toEqual({
    email,
    existing: false,
  });
  await applyRestoreRules();
  expect(await act({ kind: "read" })).toEqual({ state: "absent" });
  await expect(browser.signIn("sign_in.read_succession", { token })).rejects.toMatchObject({
    code: "not_found",
  });
});

it("enrolls a successor through the deployed Studio and returns one receipt after a lost reply", async () => {
  const { host, act, request } = await setup();
  const previous = await openAsOwner();
  expect((await host.post(path, request)).status).toBe(200);
  const result = await act({ kind: "invite", previous: null });
  assert(result.state === "pending" && result.invitation?.url);
  const token = new URL(result.invitation.url).hash.slice(1);
  const next = openStudio();
  const password = "the new owner's password";
  const { address, enrollment, recoveryCodes } = await next.signIn("sign_in.prepare_successor", {
    token,
    name: "Maya",
    password,
  });
  await next.signIn("sign_in.confirm_successor", {
    token,
    enrollment,
    code: await codeFrom(address),
  });
  await expect(next.call("staff.me", {})).rejects.toMatchObject({ code: "signed_out" });
  const finish = { kind: "finish", invitation: result.invitation.id } as const;
  await act(finish);
  const receipt = await act(finish);
  assert(receipt.state === "completed");
  await expect(previous.call("staff.me", {})).rejects.toMatchObject({ code: "signed_out" });
  expect(await next.signIn("sign_in.start", { email, password })).toEqual({ needsCode: true });
  const [code] = recoveryCodes;
  assert(code);
  await next.signIn("sign_in.finish", { code });
  expect(await next.call("staff.me", {})).toMatchObject({
    id: receipt.member,
    role: { id: "owner" },
  });
});
