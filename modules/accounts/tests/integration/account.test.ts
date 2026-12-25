import { afterEach, expect, it, vi } from "vitest";

import { accountIn, openSite, signIn, visitorOf } from "../site.ts";

afterEach(() => vi.useRealTimers());

const asha = "asha@home.example";
const accountPage = "/pakshi/account";

const fields = {
  school: { kind: "text" },
  lessons: { kind: "number", min: 0, default: 3 },
  role: { kind: "select", options: ["pupil", "teacher"], default: "pupil", readOnly: true },
  notes: { kind: "text", optional: true, private: true },
} as const;

it("asks for the required fields before there is an account, and never for a read-only one", async () => {
  const site = await openSite({ accounts: { fields } });
  const browser = site.browser();
  const details = await signIn(site, browser, asha, "/courses");
  expect(details.url.pathname).toBe("/pakshi/sign-in/details");
  const inputs = details.forms[0]?.values.map(([name]) => name) ?? [];
  expect(inputs.filter((name) => name.startsWith("field."))).toEqual(["field.school"]);
  const empty = await browser.submit(details, "/pakshi/sign-in/details", { "field.school": " " });
  expect(empty.status).toBe(422);
  expect(await site.ask("accounts.get", { by: { email: asha } })).toEqual({ ok: null });

  const done = await browser.submit(empty, "/pakshi/sign-in/details", {
    "field.school": "Hill Road",
    "field.role": "teacher",
  });
  expect(done.url.pathname).toBe("/courses");
  expect(await site.ask("accounts.current", {}, visitorOf(browser))).toMatchObject({
    ok: { school: "Hill Road", role: "pupil", lessons: 3 },
  });

  const page = await browser.open(accountPage);
  const saved = await browser.submit(page, accountPage, {
    name: "Asha",
    "field.notes": "Can't come on Mondays",
    "field.lessons": "-1",
  });
  expect(saved.html).toContain("This can&#39;t be below 0.");
  await browser.submit(page, accountPage, {
    name: "Asha",
    "field.notes": "Can't come on Mondays",
    "field.role": "teacher",
  });
  const account = accountIn(await site.ask("accounts.current", {}, visitorOf(browser)));
  expect(account).toMatchObject({ name: "Asha", role: "pupil" });
  // The site's code has to ask for a private field, and accounts have no way to ask yet.
  expect(account).not.toHaveProperty("notes");
  expect((await browser.open(accountPage)).html).toContain("Can&#39;t come on Mondays");
});

it("counts every change that comes at the same moment, and refuses what breaks a rule", async () => {
  const site = await openSite({ accounts: { join: "invited", fields } });
  expect(await site.ask("accounts.add", { person: { email: asha } })).toMatchObject({
    refused: { code: "invalid", fields: ["school"] },
  });
  const person = { email: asha, school: "Hill Road" };
  const added = await Promise.all(
    Array.from({ length: 5 }, () => site.ask("accounts.add", { person })),
  );
  const ids = new Set(added.map((answer) => accountIn(answer).id));
  expect(ids.size).toBe(1);
  const [id = ""] = ids;
  expect(await site.events()).toHaveLength(1);

  await Promise.all(
    Array.from({ length: 6 }, () =>
      site.ask("accounts.update", { id, changes: { lessons: { add: 2 } } }),
    ),
  );
  expect(await site.ask("accounts.get", { by: { id } })).toMatchObject({ ok: { lessons: 15 } });
  expect(
    await site.ask("accounts.update", { id, changes: { lessons: { add: -16 } } }),
  ).toMatchObject({ refused: { code: "out_of_range", fields: ["lessons"] } });
  expect(
    await site.ask("accounts.update", { id, changes: { rol: "teacher", name: "Asha" } }),
  ).toMatchObject({ refused: { message: expect.stringContaining("accounts has no rol") } });
});

it("signs out everywhere", async () => {
  const site = await openSite();
  const [phone, laptop] = [site.browser(), site.browser()];
  await signIn(site, phone, asha);
  await signIn(site, laptop, asha);
  const old = visitorOf(laptop);
  await phone.submit(await phone.open(accountPage), `${accountPage}/sign-out-everywhere`);
  expect(await site.currentId(old)).toBeNull();
});

it("deletes an account after a fresh sign-in, and leaves nothing of it behind", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T09:00:00Z") });
  const site = await openSite({ accounts: { fields: { photo: { kind: "file" } } } });
  const browser = site.browser();
  const details = await signIn(site, browser, asha);
  await browser.submit(details, "/pakshi/sign-in/details", {
    "field.photo": new File(["me"], "me.txt", { type: "text/plain" }),
  });
  const { id } = accountIn(await site.ask("accounts.current", {}, visitorOf(browser)));
  await site.rows(`INSERT INTO carts VALUES ('${id}')`);

  const deletePage = `${accountPage}/delete`;
  vi.setSystemTime(new Date("2027-01-02T09:00:00Z"));
  const again = await browser.submit(await browser.open(deletePage), deletePage);
  expect(again.url.pathname).toBe("/pakshi/sign-in");
  expect(await site.ask("accounts.get", { by: { id } })).toMatchObject({ ok: { id } });

  const code = await browser.submit(again, "/pakshi/sign-in", { email: asha });
  const back = await browser.submit(code, "/pakshi/sign-in/code", {
    code: await site.codeFor(asha),
  });
  expect(back.url.pathname).toBe(deletePage);
  const done = await browser.submit(back, deletePage);
  expect(done.url.pathname).toBe("/");
  expect(visitorOf(browser).session).toBeNull();
  expect((await site.events()).at(-1)).toMatchObject({
    handler: "event:account.deleted",
    input: { accountId: id },
  });

  for (const table of ["accounts", "accounts_sessions", "accounts_sign_ins", "files_used", "carts"])
    expect(await site.rows(`SELECT * FROM ${table}`)).toEqual([]);
});
