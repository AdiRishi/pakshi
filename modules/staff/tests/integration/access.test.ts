import { expect, it } from "vitest";

import { codeFrom } from "../authenticator.ts";
import { openStudio } from "../studio.ts";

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
      message: "Connect an authenticator app in your settings first.",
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

it("stops somebody at an open computer who guesses codes", async () => {
  const { owner, ownersCode } = await openStudio();
  await ownersCode();
  for (let guess = 0; guess < 10; guess++) await owner.call("shop.refund", {}, "000000");
  expect(await owner.call("shop.refund", {}, await ownersCode())).toEqual(refused("too_many"));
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
