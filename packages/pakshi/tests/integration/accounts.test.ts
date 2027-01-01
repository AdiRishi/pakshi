import { formInputs } from "@repo/definition/wire";
import { readHtml } from "@repo/formatted-text";
import { createStaffClient } from "@repo/staff-client";
import { action, defineSite, field, query } from "pakshi";
import { serve } from "pakshi/worker";
import { assert, expect, expectTypeOf } from "vitest";

import { test } from "../support/local.ts";
import { buyMembership, cancelMembership, openAccount } from "../types/sites/school/src/buying.ts";
import { site as school } from "../types/sites/school/src/site.ts";

const site = defineSite({
  name: "School",
  timeZone: "Europe/London",
  languages: ["en"],
  email: { from: "desk@school.example" },
  accounts: { join: "anyone" },
  data: {},
});

test("keeps each visitor's account and page number during overlapping queries", async ({
  local,
}) => {
  const { visit, runtime } = await local.site(site);
  const session = async (email: string) => {
    const { result } = await visit(() => site.system.accounts.add({ email }));
    return `__Host-pakshi-session=${await runtime.signIn(result.id)}`;
  };
  const asha = await session("asha@school.example");
  const ravi = await session("ravi@school.example");
  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const notes = (signedIn: boolean) =>
    query({
      signedIn,
      input: { page: field.number({ default: 1 }) },
      async run({ account, input }) {
        if (input.page === 3) {
          paused.resolve();
          await resume.promise;
        }
        return { owner: account?.email, page: input.page };
      },
    });
  const mine = notes(true);
  const shared = notes(false);
  const { result } = await visit(async () => {
    const first = mine();
    const other = visit(async () => {
      const [initial] = await Promise.all([mine({ page: 2 }), first]);
      return [initial, await mine({ page: 3 }), await shared(), await mine()];
    }, ravi);
    await Promise.race([paused.promise, other]);
    const next = await mine({ page: 2 }).finally(resume.resolve);
    return { first: await first, other: (await other).result, next };
  }, asha);
  expect(result).toStrictEqual({
    first: { owner: "asha@school.example", page: 1 },
    other: [
      { owner: "ravi@school.example", page: 2 },
      { owner: "ravi@school.example", page: 3 },
      { owner: undefined, page: 1 },
      { owner: "ravi@school.example", page: 1 },
    ],
    next: { owner: "asha@school.example", page: 2 },
  });
});

test("lets a student see and cancel their paid school membership", async ({ local }) => {
  const { visit, runtime } = await local.site(school);
  const studio = createStaffClient({ send: runtime.askAsStaff });
  const entry = { collection: "membership", id: "membership" };
  const pitch = "Take every course for a year.";
  const { revision } = await studio.call("content.save_draft", {
    ...entry,
    language: "en-IN",
    values: {
      title: "Annual membership",
      pricePerYear: { $money: [120_000, "INR"] },
      pitch: { $text: { document: readHtml(pitch), plain: pitch } },
    },
    seo: null,
    revision: null,
  });
  await studio.call("content.publish", { ...entry, languages: ["en-IN"], revision });

  const { result: student } = await visit(() =>
    school.system.accounts.add({ email: "asha@school.example" }),
  );
  const cookie = `__Host-pakshi-session=${await runtime.signIn(student.id)}`;
  const { result: sale } = await visit(buyMembership, cookie);
  assert.isTrue(sale.ok);
  await runtime.pay(new URL(sale.go, "https://saanjh.example").href, "paid");
  await runtime.settle();

  const { result: account } = await visit(openAccount, cookie);
  const courses = account.membership?.opens?.courses;
  expectTypeOf(courses).toEqualTypeOf<readonly string[] | undefined>();
  expect(courses).toEqual(["all"]);
  await visit(cancelMembership, cookie);
  const { result: updated } = await visit(openAccount, cookie);
  expect(updated.membership?.renewal).toBe("off");
});

test("signs in with the emailed code and invalidates the browser session on sign-out", async ({
  local,
}) => {
  const { visit, runtime } = await local.site(site);
  const email = "asha@school.example";
  const send = action(() => site.accounts.signIn.send(email));
  const verify = action({
    input: { code: field.text() },
    run: ({ input }) => site.accounts.signIn.check({ code: input.code, returnTo: "/notes?new" }),
  });
  const sent = await visit(() => send());
  expect(sent.result).toMatchObject({ ok: true });
  const signingIn = sent.response.headers
    .getSetCookie()
    .find((line) => line.startsWith("__Host-pakshi-signing-in="));
  assert.isDefined(signingIn);
  await runtime.settle();
  const message = (await runtime.emails()).find(({ to }) => to === email);
  const code = /^\d{4}\s\d{4}/u.exec(message?.subject ?? "")?.[0];
  assert.isDefined(code);
  const signedIn = await visit(() => verify({ code }), signingIn.split(";")[0]);
  expect(signedIn.result).toMatchObject({ ok: true, go: "/notes?new" });
  expect(signedIn.response.headers.get("Cache-Control")).toBe("no-store");
  const session = signedIn.response.headers
    .getSetCookie()
    .find((line) => line.startsWith("__Host-pakshi-session="));
  assert.isDefined(session);
  expect(session).toContain("HttpOnly");
  expect(session).toContain("Secure");
  const [cookie] = session.split(";");
  const current = () => visit(() => site.accounts.current(), cookie);
  expect((await current()).result).toMatchObject({ email });
  const signOut = action(() => site.accounts.signOut());
  const signedOut = await visit(() => signOut(), cookie);
  expect(signedOut.response.headers.getSetCookie()).toContainEqual(
    expect.stringMatching(/^__Host-pakshi-session=;.*Max-Age=0/u),
  );
  expect((await current()).result).toBeNull();
});

test("prevents a link or a nested action from sending a sign-in code or signing a visitor out", async ({
  local,
}) => {
  const { visit, runtime } = await local.site(site);
  const email = "asha@school.example";
  const { result: account } = await visit(() => site.system.accounts.add({ email }));
  const cookie = `__Host-pakshi-session=${await runtime.signIn(account.id)}`;
  const send = () => site.accounts.signIn.send("other@school.example");
  const nested = action(send);
  for (const run of [
    query(send),
    query(() => nested()),
    query(() => site.accounts.signOut()),
    send,
  ]) {
    await expect(visit(async () => run(), cookie)).rejects.toThrow(/action/u);
  }
  expect((await visit(() => site.accounts.current(), cookie)).result).toMatchObject({ email });
  await runtime.settle();
  expect(await runtime.emails()).toEqual([]);
});

test("syncs an app user with extra session fields and finds the account by app ID", async ({
  local,
}) => {
  const app = defineSite({
    name: "Harbour",
    timeZone: "Europe/London",
    languages: ["en"],
    data: {},
    accounts: {},
    pages: { signIn: "/enter" },
  });
  const { visit } = await local.site(app);
  const user = {
    id: "user_asha",
    email: "asha@school.example",
    emailVerified: true,
    name: "Asha",
    image: null,
    createdAt: new Date(),
  };
  await visit(() => app.system.accounts.sync(user));
  const { result } = await visit(() => app.system.accounts.get({ userId: user.id }));
  expect(result).toMatchObject({ userId: "user_asha", email: "asha@school.example", name: "Asha" });
});

test("lets nothing private wait in the browser while somebody signs in", async ({ local }) => {
  const code = field.text({ private: true, optional: true });
  const open = action({
    signedIn: true,
    input: { name: field.text(), door: field.group({ optional: true, fields: { code } }) },
    run: () => null,
  });
  const { visit } = await local.site(site);
  const waits = async (input: Parameters<typeof serve>[1]) => {
    // SAFETY: It is an action of this site.
    const { result } = await visit(() => serve(open as never, input));
    return result;
  };
  const at = "/pakshi/sign-in";
  expect(await waits({ name: "Ana" })).toMatchObject({ signIn: { at, waits: true } });
  expect(await waits({ name: "Ana", door: { code: null } })).toMatchObject({
    signIn: { waits: true },
  });
  expect(await waits({ name: "Ana", door: { code: "1234" } })).toMatchObject({
    signIn: { waits: false },
  });
});

test("accepts typed and fixed fields, browser line endings and a complete UK address", async ({
  local,
}) => {
  const order = action({
    input: {
      name: field.text(),
      note: field.text({ maxLength: 5 }),
      home: field.address(),
      kiln: field.text(),
    },
    run: ({ input }) => input,
  });
  const { visit } = await local.site(site);
  const form = new FormData();
  form.set(formInputs.trap, "");
  form.set(formInputs.waited, "60000");
  const written = {
    name: "Bea",
    // A browser counts the line break once, and sends two characters.
    note: "ab\r\ncd",
    "home.line1": "1 High Street",
    "home.city": "Leeds",
    "home.postcode": "LS1 1AA",
    "home.country": "UK",
    "pakshi.values": JSON.stringify({ kiln: "Kiln 2", name: "Ana" }),
  };
  for (const [name, value] of Object.entries(written)) form.set(name, value);
  // SAFETY: It is an action of this site.
  const { result } = await visit(() => serve(order as never, form));
  expect(result).toMatchObject({
    answer: {
      ok: true,
      value: {
        name: "Bea",
        note: "ab\ncd",
        kiln: "Kiln 2",
        home: { country: "GB", city: "Leeds", postcode: "LS1 1AA" },
      },
    },
  });
});
