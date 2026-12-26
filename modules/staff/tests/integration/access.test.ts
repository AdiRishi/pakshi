import { codeFrom } from "@repo/testing/authenticator";
import { expect, it, vi } from "vitest";

import { connectApp, openStudio, password } from "../studio.ts";

const refused = (code: string) => ({ refused: expect.objectContaining({ code }) });

it("lets each role do what is in it, and nothing else", async () => {
  const { hire } = await openStudio();
  const questions = {
    pack: ["shop.pack", {}],
    write: ["shop.write", { collection: "walks" }],
    "change a sighting": ["shop.write", { collection: "sightings" }],
    "read an order": ["shop.open_order", {}],
    "see the team": ["staff.list", {}],
  } as const;
  const reached: Record<string, string[]> = {};
  const codes = new Set<string>();
  for (const role of ["owner", "manager", "packer", "writer", "bookkeeper"]) {
    const { browser } = await hire(role, `new-${role}`);
    const can: string[] = [];
    for (const [what, [call, input]] of Object.entries(questions)) {
      const answer = await browser.call(call, input);
      if ("ok" in answer) can.push(what);
      else if ("refused" in answer) codes.add(answer.refused.code);
    }
    reached[role] = can;
  }
  expect(reached).toEqual({
    owner: ["pack", "write", "change a sighting", "read an order", "see the team"],
    manager: ["pack", "write", "change a sighting", "read an order"],
    packer: ["pack", "read an order"],
    writer: ["write"],
    bookkeeper: ["read an order"],
  });
  expect([...codes]).toEqual(["not_allowed"]);
});

it("takes every amount out of an answer for whoever may not see money", async () => {
  const { hire } = await openStudio();
  const linesFor = async (role: string) =>
    (await (await hire(role, role)).browser.get<{ lines: unknown }>("shop.open_order")).lines;
  expect(await linesFor("bookkeeper")).toEqual([{ $money: [1250, "GBP"] }]);
  expect(await linesFor("packer")).toEqual([{ $money: null }]);
});

it("tells the call who asks, and brings the files", async () => {
  const { owner } = await openStudio();
  const form = new FormData();
  form.set("call", JSON.stringify({ call: "shop.add_photo", input: { photo: { $file: 0 } } }));
  form.set("0", new File(["owl"], "owl.jpg"));
  const answer = await owner.send("/staff/call", form);
  expect(await answer.json()).toEqual({ ok: { photo: "owl.jpg", by: "Olga" } });
});

it("asks for a code each time that somebody gives money back", async () => {
  const { hire, openBrowser } = await openStudio();
  const { browser, email } = await hire("manager", "Mira");
  // There is no app yet, so a code can't help.
  expect(await browser.call("shop.refund", {}, "123456")).toEqual({
    refused: expect.objectContaining({
      message: "Connect an authenticator app in your account first.",
    }),
  });

  const other = openBrowser();
  await other.start(email);
  const { address, recoveryCodes } = await browser.get<{
    address: string;
    recoveryCodes: string[];
  }>("staff.connect_authenticator", { password: "correct horse battery" });
  await browser.get("staff.confirm_authenticator", { code: await codeFrom(address) });
  const needsCode = {
    refused: expect.objectContaining({ code: "second_step", fields: ["code"] }),
  };
  expect(await browser.call("shop.refund")).toEqual(needsCode);
  expect(await browser.call("shop.refund", {}, "000000")).toEqual(needsCode);
  vi.setSystemTime(Date.now() + 30_000);
  expect(await browser.call("shop.refund", {}, await codeFrom(address))).toEqual({ ok: null });
  expect(await browser.call("shop.refund")).toEqual(needsCode);
  // This one only knew the password.
  expect(await other.call("staff.me")).toEqual(refused("signed_out"));

  expect(await other.start(email)).toEqual({ ok: { needsCode: true } });
  expect(await other.call("staff.me")).toEqual(refused("signed_out"));
  expect(await other.signIn("sign_in.finish", { code: "not-a-code" })).toEqual(refused("invalid"));
  const finish = { code: recoveryCodes[0]! };
  expect(await other.signIn("sign_in.finish", finish)).toEqual({ ok: null });
  expect(await other.call("shop.refund")).toEqual(needsCode);

  const third = openBrowser();
  await third.start(email);
  expect(await third.signIn("sign_in.finish", finish)).toEqual(refused("invalid"));
});

it("lets nobody on without an authenticator app once an owner asks the team for one", async () => {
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

  // Somebody new comes to the same question.
  const { browser: ravi } = await hire("manager", "Ravi");
  expect(await ravi.call("shop.count", { numbers: [1] })).toEqual(first);
  vi.setSystemTime(Date.now() + 30_000);
  await ask(false, await ownersCode());
  expect(await ravi.call("shop.count", { numbers: [1] })).toEqual({ ok: null });
});

it("takes each code a single time", async () => {
  const { owner, ownersCode, openBrowser } = await openStudio();
  const code = await ownersCode();
  expect(await owner.call("shop.refund", {}, code)).toEqual({ ok: null });
  const again = {
    refused: expect.objectContaining({ message: expect.stringContaining("used already") }),
  };
  expect(await owner.call("shop.refund", {}, code)).toEqual(again);
  // Nor does it open another browser, for somebody who saw it.
  const other = openBrowser();
  await other.start("owner@birds.example");
  expect(await other.signIn("sign_in.finish", { code })).toEqual(again);
  expect(await other.call("staff.me")).toEqual(refused("signed_out"));
  expect(await owner.call("shop.refund", {}, await ownersCode())).toEqual({ ok: null });
});

it("stops a thief who guesses codes from many networks, and tells whose session it is", async () => {
  const { owner, ownersCode, emails } = await openStudio();
  await ownersCode();
  const guess = (network: number, code: string) =>
    owner.stolenAt(`198.51.${network}.7`).call("shop.refund", {}, code);
  for (let network = 0; network < 9; network++)
    expect(await guess(network, "000000")).toEqual(refused("second_step"));
  expect(await guess(9, "000000")).toEqual(refused("too_many"));
  expect(await guess(10, await ownersCode())).toEqual(refused("too_many"));
  // Another call would tell them which code is right.
  expect(await owner.call("staff.confirm_authenticator", { code: "000000" })).toEqual(
    refused("duplicate"),
  );
  expect((await emails()).at(-1)).toMatchObject({
    to: "owner@birds.example",
    subject: "Somebody is guessing your codes for Rare birds",
  });
  vi.setSystemTime(Date.now() + 15 * 60_000);
  expect(await guess(10, await ownersCode())).toEqual({ ok: null });

  // What the email says to do keeps the thief out, who has a copy of the same session.
  const thief = owner.stolenAt("198.51.11.7");
  const next = "a new and longer password";
  expect(await owner.call("staff.change_password", { current: password, next })).toEqual({
    ok: null,
  });
  expect(await thief.call("staff.me")).toEqual(refused("signed_out"));
  expect(await owner.get("staff.me")).toMatchObject({ email: "owner@birds.example" });
});

it("says in the log that something stopped halfway, if it had saved a part", async () => {
  const { owner, rows } = await openStudio();
  const count = (...numbers: number[]) => owner.call("shop.count", { numbers });
  expect(await count(-1)).toEqual(refused("invalid"));
  expect(await count(3, -1)).toEqual(refused("invalid"));
  expect(await count(4, 5)).toEqual({ ok: null });
  expect(await rows("SELECT number FROM shop_counts")).toHaveLength(3);
  const { items } = await owner.get<{ items: { operation: string; hasFailed: boolean }[] }>(
    "activity.list",
    { search: null, cursor: null },
  );
  expect(
    items.filter(({ operation }) => operation === "shop.count").map(({ hasFailed }) => hasFailed),
  ).toEqual([false, true]);
});

it("does nothing that a page of another site asks for", async () => {
  const { owner } = await openStudio();
  const change = JSON.stringify({
    call: "staff.save_settings",
    input: { name: "Mallory", getsEmails: true },
  });
  const requests: Record<string, string>[] = [
    { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
    { Origin: "https://birds.example", "Sec-Fetch-Site": "same-site" },
    { Origin: "null" },
    {},
  ];
  for (const headers of requests)
    expect((await owner.send("/staff/call", change, headers)).status).toBe(403);
  expect(await owner.get("staff.me")).toMatchObject({ name: "Olga", getsEmails: false });
});
