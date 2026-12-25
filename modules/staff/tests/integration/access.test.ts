import { expect, it } from "vitest";

import { roles } from "../../src/contract/roles.ts";
import { codeFrom } from "../authenticator.ts";
import { openBrowser, openStudio } from "../studio.ts";

const refused = (code: string) => ({ refused: expect.objectContaining({ code }) });

it("gives each role its own areas and nothing else", async () => {
  const { hire } = await openStudio();
  const oneCallForEachArea = {
    content: "shop.write_page",
    records: "shop.pack_order",
    money: "shop.see_payments",
    team: "staff.list",
    settings: "shop.choose_currency",
  };
  const reached: Record<string, string[]> = {};
  const codes = new Set<string>();
  for (const role of roles) {
    const { browser } = await hire(role, `new-${role}`);
    reached[role] = [];
    for (const [area, call] of Object.entries(oneCallForEachArea)) {
      const answer = await browser.call(call);
      if ("ok" in answer) reached[role].push(area);
      else if ("refused" in answer) codes.add(answer.refused.code);
    }
    expect(await browser.get("staff.me")).toMatchObject({ role, areas: reached[role] });
  }
  expect(reached).toEqual({
    owner: ["content", "records", "money", "team", "settings"],
    manager: ["content", "records", "money"],
    editor: ["content"],
    helper: ["records"],
  });
  expect([...codes]).toEqual(["not_allowed"]);
});

it("tells the call who asks, and brings the files", async () => {
  const { owner } = await openStudio();
  const form = new FormData();
  form.set("call", JSON.stringify({ call: "shop.add_photo", input: { photo: { $file: 0 } } }));
  form.set("0", new File(["owl"], "owl.jpg"));
  const answer = await owner.send("/staff/call", form);
  expect(await answer.json()).toEqual({ ok: { photo: "owl.jpg", by: "Olga" } });
});

it("gives money back only for somebody who signed in with a code", async () => {
  const { hire } = await openStudio();
  const { browser, email } = await hire("manager", "Mira");
  expect(await browser.call("shop.refund")).toEqual(refused("second_step"));

  const other = openBrowser();
  await other.start(email);
  const { address, recoveryCodes } = await browser.get<{
    address: string;
    recoveryCodes: string[];
  }>("staff.connect_authenticator", { password: "correct horse battery" });
  expect(await browser.call("shop.refund")).toEqual(refused("second_step"));
  await browser.get("staff.confirm_authenticator", { code: await codeFrom(address) });
  expect(await browser.call("shop.refund")).toEqual({ ok: null });
  // This one only knew the password.
  expect(await other.call("staff.me")).toEqual(refused("signed_out"));

  expect(await other.start(email)).toEqual({ ok: { needsCode: true } });
  expect(await other.call("staff.me")).toEqual(refused("signed_out"));
  expect(await other.signIn("sign_in.finish", { code: "not-a-code" })).toEqual(refused("invalid"));
  const finish = { code: recoveryCodes[0]! };
  expect(await other.signIn("sign_in.finish", finish)).toEqual({ ok: null });
  expect(await other.call("shop.refund")).toEqual({ ok: null });

  const third = openBrowser();
  await third.start(email);
  expect(await third.signIn("sign_in.finish", finish)).toEqual(refused("invalid"));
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
