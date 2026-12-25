import { afterEach, expect, it, vi } from "vitest";

import { openStudio, tokenOf } from "../studio.ts";

const refused = (code: string) => ({ refused: expect.objectContaining({ code }) });

afterEach(() => vi.useRealTimers());

it("ends everything that a removed colleague had", async () => {
  const { owner, hire, openBrowser } = await openStudio();
  const { browser, email, id } = await hire("owner", "Jon");
  const friend = await browser.get<{ url: string }>("staff.invite", {
    email: "friend@else.example",
    role: "owner",
  });
  await owner.get("staff.remove", { id });
  expect(await browser.call("staff.me")).toEqual(refused("signed_out"));
  expect(await openBrowser().start(email)).toEqual(refused("invalid"));
  expect(await openBrowser().accept(friend.url)).toEqual(refused("not_found"));
});

it("opens an invitation again after a reload, and accepts it once", async () => {
  const { owner, emails, openBrowser } = await openStudio();
  const invited = { email: "Mira@birds.example ", role: "editor" };
  const first = await owner.get<{ url: string }>("staff.invite", invited);
  const { url } = await owner.get<{ url: string }>("staff.invite", invited);
  expect((await emails()).at(-1)).toMatchObject({
    to: "mira@birds.example",
    text: expect.stringContaining(url),
  });
  // Nothing after `#` leaves the browser, so no log and no other site gets the secret.
  expect(url).toMatch(/^https:\/\/studio\.example\/studio\/invitation#[\da-f]{64}$/u);

  expect(await openBrowser().accept(first.url)).toEqual(refused("not_found"));
  const page = openBrowser();
  for (let load = 0; load < 2; load++)
    expect(await page.signIn("sign_in.read_invitation", { token: tokenOf(url) })).toEqual({
      ok: { email: "mira@birds.example", role: "editor" },
    });
  const answers = await Promise.all([openBrowser().accept(url), openBrowser().accept(url)]);
  expect(answers).toHaveLength(2);
  expect(answers).toContainEqual({ ok: null });
  expect(answers).toContainEqual(refused("not_found"));
});

it("keeps the links of emails that failed out of the database", async () => {
  const { owner, openBrowser, settle, rows } = await openStudio({ losesEmails: true });
  await owner.get("staff.invite", { email: "mira@birds.example", role: "editor" });
  await openBrowser().signIn("sign_in.forgot_password", { email: "owner@birds.example" });
  await settle();
  const failed = await rows("SELECT payload FROM pakshi_jobs_failed ORDER BY payload");
  expect(failed.map(({ payload }) => payload)).toEqual([
    '{"to":"mira@birds.example"}',
    '{"to":"owner@birds.example"}',
  ]);
});

it("forgets an invitation after seven days", async () => {
  const { owner, openBrowser } = await openStudio();
  const { url } = await owner.get<{ url: string }>("staff.invite", {
    email: "mira@birds.example",
    role: "editor",
  });
  const day = 86_400_000;
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 7 * day - 60_000 });
  const read = () => openBrowser().signIn("sign_in.read_invitation", { token: tokenOf(url) });
  expect(await read()).toHaveProperty("ok");
  vi.setSystemTime(Date.now() + 120_000);
  expect(await read()).toEqual(refused("not_found"));
  expect(await openBrowser().accept(url)).toEqual(refused("not_found"));
});

it("always keeps an owner, also when two owners give up at the same moment", async () => {
  const { owner, hire } = await openStudio();
  const { id } = await owner.get<{ id: string }>("staff.me");
  expect(await owner.call("staff.remove", { id })).toEqual(refused("condition"));
  expect(await owner.call("staff.change_role", { id, role: "editor" })).toEqual(
    refused("condition"),
  );
  const jon = await hire("owner", "Jon");
  await Promise.all([
    owner.call("staff.change_role", { id, role: "editor" }),
    jon.browser.call("staff.change_role", { id: jon.id, role: "editor" }),
  ]);
  const people = [
    await owner.get<{ role: string }>("staff.me"),
    await jon.browser.get<{ role: string }>("staff.me"),
  ];
  expect(people.filter(({ role }) => role === "owner")).toHaveLength(1);
});

it("lets an owner help a colleague on a site that sends no emails", async () => {
  const { owner, hire, openBrowser } = await openStudio({ sendsEmails: false });
  const { browser, email, id } = await hire("helper", "Ravi");
  const { url } = await owner.get<{ url: string }>("staff.make_password_link", { id });
  const token = tokenOf(url);
  const next = "a new and longer password";
  const fresh = openBrowser();
  expect(await fresh.signIn("sign_in.set_password", { token, password: next })).toEqual({
    ok: { needsCode: false },
  });
  expect(await fresh.get("staff.me")).toMatchObject({ email });
  expect(await browser.call("staff.me")).toEqual(refused("signed_out"));
  expect(await fresh.signIn("sign_in.set_password", { token, password: next })).toEqual(
    refused("not_found"),
  );
});

it("tells every owner when somebody makes another link for one", async () => {
  const { hire, emails, linkFor } = await openStudio();
  await hire("owner", "Jon");
  await hire("manager", "Mira");
  const before = (await emails()).length;
  await linkFor("stranger@else.example");
  const sent = (await emails()).slice(before);
  expect(sent.map(({ to }) => to).toSorted()).toEqual(["jon@birds.example", "owner@birds.example"]);
  expect(sent[0]?.text).toContain("stranger@else.example becomes an owner");
});

it("remembers for each person which language they want Studio in", async () => {
  const { owner, hire, openBrowser } = await openStudio();
  const mira = await hire("editor", "Mira");
  await mira.browser.get("staff.choose_language", { language: "fr" });
  const phone = openBrowser();
  await phone.start(mira.email);
  expect(await phone.get("staff.me")).toMatchObject({ name: "Mira", language: "fr" });
  expect(await owner.get("staff.me")).toMatchObject({ name: "Olga", language: "en" });
});
