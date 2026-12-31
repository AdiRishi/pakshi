import { assert, expect, it } from "vitest";

import { connectApp, openStudio, password, refused } from "../studio.ts";

it("limits team management, publishing, orders and amounts to the roles that need them", async () => {
  const { owner, hire } = await openStudio();
  const access = async (member: typeof owner) => ({
    pack: await member.call("shop.pack"),
    order: await member.call("shop.open_order"),
    write: await member.call("shop.write", { collection: "walks" }),
    publish: await member.call("shop.publish"),
    sightings: await member.call("shop.write", { collection: "sightings" }),
    team: await member.call("staff.list"),
  });
  const yes = { ok: null };
  const no = refused("not_allowed");
  const order = { ok: { buyer: "Asha", lines: [{ $money: [1250, "GBP"] }] } };
  const slip = { ok: { buyer: "Asha", lines: [{ $money: null }] } };
  const team = { ok: expect.objectContaining({ members: expect.any(Array) }) };
  expect({
    owner: await access(owner),
    manager: await access((await hire("manager", "Mira")).browser),
    packer: await access((await hire("packer", "Ravi")).browser),
    editor: await access((await hire("editor", "Asha")).browser),
    writer: await access((await hire("writer", "Anna")).browser),
    bookkeeper: await access((await hire("bookkeeper", "Jon")).browser),
  }).toEqual({
    owner: { pack: yes, order, write: yes, publish: yes, sightings: yes, team },
    manager: { pack: yes, order, write: yes, publish: yes, sightings: yes, team: no },
    packer: { pack: yes, order: slip, write: no, publish: no, sightings: no, team: no },
    editor: { pack: no, order: no, write: yes, publish: yes, sightings: no, team: no },
    writer: { pack: no, order: no, write: yes, publish: no, sightings: no, team: no },
    bookkeeper: { pack: no, order, write: no, publish: no, sightings: no, team: no },
  });
});

it("lets an owner preview the packer's order without changing it or losing their own role", async () => {
  const { owner } = await openStudio();
  expect(await owner.preview("packer", "shop.open_order")).toEqual({
    ok: { buyer: "Asha", lines: [{ $money: null }] },
  });
  expect(await owner.preview("packer", "shop.pack")).toEqual(refused("not_allowed"));
  expect(await owner.call("shop.pack")).toEqual({ ok: null });
  expect(await owner.get("staff.me")).toMatchObject({ role: { id: "owner" }, isLooking: false });
});

it("delivers the selected binary upload to the shop as the signed-in staff member", async () => {
  const { owner } = await openStudio();
  const form = new FormData();
  form.set("call", JSON.stringify({ call: "shop.add_photo", input: { photo: { $file: 1 } } }));
  form.set("0", new File(["notes"], "field-notes.txt"));
  form.set(
    "1",
    new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "owl.jpg", { type: "image/jpeg" }),
  );
  const answer = await owner.send("/staff/call", form);
  expect(await answer.json()).toEqual({
    ok: { photo: "owl.jpg", bytes: 4, actor: "staff", by: "Olga" },
  });
});

const needsCode = { refused: expect.objectContaining({ code: "second_step", fields: ["code"] }) };

it("requires an authenticator before the first refund and fresh approval for the next", async () => {
  const { hire } = await openStudio();
  const { browser } = await hire("manager", "Mira");
  expect(await browser.call("shop.refund")).toEqual(refused("second_step"));
  expect(await browser.get("staff.me")).toMatchObject({
    hasAuthenticator: false,
    needsAuthenticator: true,
  });
  const app = await connectApp(browser);
  expect(await browser.call("shop.refund")).toEqual(needsCode);
  expect(await browser.call("shop.refund", {}, "invalid")).toEqual(needsCode);
  expect(await browser.call("shop.refund", {}, await app.read())).toEqual({ ok: null });
  expect(await browser.call("shop.refund")).toEqual(needsCode);
});

it("ends password-only sessions on enrollment and lets a recovery code sign in once", async () => {
  const { owner, openBrowser } = await openStudio();
  const email = "owner@birds.example";
  const other = openBrowser();
  expect(await other.start(email)).toEqual({ ok: { needsCode: false } });
  const {
    recoveryCodes: [code],
  } = await connectApp(owner);
  assert.isDefined(code);
  expect(await other.call("staff.me")).toEqual(refused("signed_out"));

  expect(await other.start(email)).toEqual({ ok: { needsCode: true } });
  expect(await other.call("staff.me")).toEqual(refused("signed_out"));
  expect(await other.signIn("sign_in.finish", { code })).toEqual({ ok: null });
  expect(await other.call("shop.refund")).toEqual(needsCode);
  const third = openBrowser();
  expect(await third.start(email)).toEqual({ ok: { needsCode: true } });
  expect(await third.signIn("sign_in.finish", { code })).toEqual(refused("invalid"));
  expect(await third.call("staff.me")).toEqual(refused("signed_out"));
});

it("applies the authenticator policy to current and new staff until an owner lifts it", async () => {
  const { owner, ownersCode, hire } = await openStudio();
  const { browser: mira } = await hire("manager", "Mira");
  const ask = (isRequired: boolean, code?: string) =>
    owner.call("staff.require_app", { isRequired }, code);
  // An owner without the app of their own would lock themselves out.
  expect(await ask(true)).toEqual(refused("second_step"));
  expect(await ask(true, await ownersCode())).toEqual({ ok: null });
  expect(await owner.get("staff.list")).toMatchObject({ isAppRequired: true });

  const first = { refused: expect.objectContaining({ code: "second_step", fields: ["app"] }) };
  expect(await mira.call("shop.count", { numbers: [1] })).toEqual(first);
  expect(await mira.call("staff.views", { list: null })).toEqual(first);
  expect(await mira.get("staff.me")).toMatchObject({ mustConnect: true });
  await connectApp(mira);
  expect(await mira.get("staff.me")).toMatchObject({ mustConnect: false });
  expect(await mira.call("shop.count", { numbers: [1] })).toEqual({ ok: null });

  const { browser: ravi } = await hire("manager", "Ravi");
  expect(await ravi.call("shop.count", { numbers: [1] })).toEqual(first);
  expect(await ask(false, await ownersCode())).toEqual({ ok: null });
  expect(await ravi.call("shop.count", { numbers: [1] })).toEqual({ ok: null });
});

it("rejects a spent refund code for both another refund and a new sign-in", async () => {
  const { owner, openBrowser } = await openStudio();
  const app = await connectApp(owner);
  const code = await app.read();
  expect(await owner.call("shop.refund", {}, code)).toEqual({ ok: null });
  expect(await owner.call("shop.refund", {}, code)).toEqual(needsCode);
  const other = openBrowser();
  expect(await other.start("owner@birds.example")).toEqual({ ok: { needsCode: true } });
  expect(await other.signIn("sign_in.finish", { code })).toEqual(refused("invalid"));
  expect(await other.call("staff.me")).toEqual(refused("signed_out"));
  const [fresh] = app.recoveryCodes;
  assert.isDefined(fresh);
  expect(await owner.call("shop.refund", {}, fresh)).toEqual({ ok: null });
});

it("alerts the owner and pauses approvals across networks for fifteen minutes", async () => {
  const { owner, ownersCode, emails, clock } = await openStudio();
  const valid = await ownersCode();
  const guess = (network: number, code: string) =>
    owner.stolenAt(`198.51.${network}.7`).call("shop.refund", {}, code);
  for (let network = 0; network < 9; network++)
    expect(await guess(network, "0000000")).toEqual(refused("second_step"));
  expect(await guess(9, "0000000")).toEqual(refused("too_many"));
  expect(await guess(10, valid)).toEqual(refused("too_many"));
  expect(await owner.call("staff.confirm_authenticator", { code: "0000000" })).toEqual(
    refused("duplicate"),
  );
  expect(await emails()).toMatchObject([
    {
      to: "owner@birds.example",
      subject: expect.stringContaining("Rare birds"),
      text: expect.stringContaining("15"),
    },
  ]);
  clock.now += 15 * 60_000 - 1;
  expect(await owner.call("shop.refund", {}, valid)).toEqual(refused("too_many"));
  clock.now += 1;
  expect(await owner.call("shop.refund", {}, valid)).toEqual({ ok: null });
});

it("keeps the browser that changed the password signed in and signs out the other browser", async () => {
  const { owner, openBrowser } = await openStudio();
  const other = openBrowser();
  expect(await other.start("owner@birds.example")).toEqual({ ok: { needsCode: false } });
  const previousSession = owner.stolenAt("198.51.100.11");
  const next = "a new and longer password";
  expect(await owner.call("staff.change_password", { current: password, next })).toEqual({
    ok: null,
  });
  expect(await other.call("staff.me")).toEqual(refused("signed_out"));
  expect(await previousSession.call("staff.me")).toEqual(refused("signed_out"));
  expect(await owner.get("staff.me")).toMatchObject({ email: "owner@birds.example" });
});

it("logs a partial stock count as failed and omits one that saved nothing", async () => {
  const { owner } = await openStudio();
  const count = (...numbers: number[]) => owner.call("shop.count", { numbers });
  const logged = async () => {
    const { items } = await owner.get("activity.list", { search: null, cursor: null });
    return items.filter(({ operation }) => operation === "shop.count");
  };
  expect(await count(-1)).toEqual(refused("invalid"));
  expect(await logged()).toEqual([]);
  expect(await count(3, -1)).toEqual(refused("invalid"));
  expect(await logged()).toMatchObject([{ hasFailed: true, by: { name: "Olga" } }]);
  expect(await count(4, 5)).toEqual({ ok: null });
  expect(await logged()).toMatchObject([{ hasFailed: false }, { hasFailed: true }]);
});

it("reserves assignment lists and changes for owners and logs their own grants", async () => {
  const { owner, ownersCode, hire } = await openStudio();
  const { id } = await owner.get("staff.me");
  const { browser } = await hire("manager", "Mira");
  const { revision, assignments } = await owner.get("staff.assignments", { id });
  expect(assignments).toEqual([]);
  const grant = {
    id,
    revision,
    directory: "sightings",
    assignments: [{ target: null, role: "manager" }],
  };
  expect(await browser.call("staff.assignments", { id })).toEqual(refused("not_allowed"));
  expect(await browser.call("staff.save_assignments", grant)).toEqual(refused("not_allowed"));
  expect(await owner.call("staff.save_assignments", grant)).toEqual(refused("second_step"));
  await owner.get("staff.save_assignments", grant, await ownersCode());
  const current = await owner.get("staff.assignments", { id });
  await owner.get(
    "staff.save_assignments",
    { ...grant, revision: current.revision, assignments: [] },
    await ownersCode(),
  );
  const { items } = await owner.get("activity.list", { search: null, cursor: null });
  expect(items.filter(({ operation }) => operation === "staff.save_assignments")).toMatchObject([
    {
      by: { name: "Olga" },
      thing: { kind: "member", id, name: "Olga" },
      changes: [{ label: "All sightings", before: "manager", after: null }],
    },
    {
      by: { name: "Olga" },
      thing: { id },
      changes: [{ label: "All sightings", before: null, after: "manager" }],
    },
  ]);
});

it("keeps directory owner grants out of site administration and other profiles", async () => {
  const { owner, ownersCode, hire } = await openStudio();
  const { browser, id } = await hire("packer", "Ana");
  const ben = await hire("packer", "Ben");
  const before = await browser.get("staff.me");
  const { revision } = await owner.get("staff.assignments", { id });
  await owner.get(
    "staff.save_assignments",
    {
      id,
      revision,
      directory: "sightings",
      assignments: [{ target: null, role: "owner" }],
    },
    await ownersCode(),
  );
  expect((await owner.get("staff.assignments", { id })).assignments).toEqual([
    { directory: "sightings", target: null, role: "owner" },
  ]);
  expect((await owner.get("staff.assignments", { id: ben.id })).assignments).toEqual([]);
  expect((await browser.get("staff.me")).permissions).toEqual(before.permissions);
  expect(await browser.call("staff.list")).toEqual(refused("not_allowed"));
});

it("reports only the caller's unused recovery codes, including when the last is spent", async () => {
  const { owner, hire } = await openStudio();
  const { browser } = await hire("manager", "Mira");
  const status = () => owner.call("staff.recovery_options");
  expect(await status()).toEqual({ ok: "no_app" });
  const app = await connectApp(owner);
  expect(await browser.call("staff.recovery_options")).toEqual({ ok: "no_app" });
  for (const code of app.recoveryCodes) {
    expect(await status()).toEqual({ ok: "available" });
    expect(await owner.call("shop.refund", {}, code)).toEqual({ ok: null });
  }
  expect(await status()).toEqual({ ok: "exhausted" });
});
