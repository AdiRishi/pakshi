import { beforeAll, expect, it } from "vitest";

import { openWithGoogle, simulateGoogle } from "../google.ts";
import { ownPageIn } from "../own-page.ts";
import { accountIn, openSite, signIn, visitorOf } from "../site.ts";

beforeAll(simulateGoogle);

const asha = "asha@home.example";
const tooMany = { code: "too_many" };
const wrong = { code: "invalid", fields: ["code"] };

it("signs somebody in on the site's own page, which knows where they were when it loads again", async () => {
  const site = await openSite({ pages: { signIn: "/welcome" } });
  const browser = site.browser();
  browser.cookies.set("__Host-pakshi-guest", "guest-1");
  const page = ownPageIn(site, browser);
  expect(await page.open("/courses?page=2")).toMatchObject({
    isSignedIn: false,
    sentTo: null,
    returnTo: "/courses?page=2",
  });
  expect(await page.send("home.example")).toMatchObject({ code: "invalid", fields: ["email"] });
  await page.send(" Asha@Home.example ");
  expect(await page.open()).toMatchObject({ sentTo: asha });
  // The next one at this computer doesn't read whose code is on its way.
  expect(await page.open()).toMatchObject({ sentTo: "a…@home.example" });
  expect(await page.check("1", "/courses")).toMatchObject(wrong);

  const code = await site.codeFor(asha);
  expect(await page.check(code, "/courses?page=2")).toEqual({
    to: "https://school.example/courses?page=2",
  });
  const account = accountIn(
    await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }),
  );
  expect(account.email).toBe(asha);
  expect(site.moves).toContainEqual({ guest: "guest-1", account: account.id, email: asha });
  expect(await page.open()).toMatchObject({ isSignedIn: true, sentTo: null });
});

it("asks for what the site needs to know, on Pakshi's page, before somebody is in", async () => {
  const site = await openSite({ accounts: { fields: { school: { kind: "text" } } } });
  const browser = site.browser();
  const page = ownPageIn(site, browser);
  await page.send(asha);
  const { to } = await page.check(await site.codeFor(asha), "/courses");
  expect(await page.open("/courses")).toMatchObject({
    isSignedIn: false,
    details: "/pakshi/sign-in/details?returnTo=https%3A%2F%2Fschool.example%2Fcourses",
  });
  const done = await browser.submit(await browser.open(to ?? ""), "/pakshi/sign-in/details", {
    "field.school": "Hill Road",
  });
  expect(done.url.href).toBe("https://school.example/courses");
  expect(await page.open()).toMatchObject({ isSignedIn: true });
});

it("returns to the custom page with a one-time explanation after losing sign-in progress", async () => {
  const site = await openSite({ pages: { signIn: "/welcome" } });
  const browser = site.browser();
  const page = ownPageIn(site, browser);
  await page.send(asha);
  browser.cookies.clear();
  const { to } = await page.check(await site.codeFor(asha), "/courses");
  const back = new URL(to ?? "");
  expect(back.pathname).toBe("/welcome");
  expect(back.searchParams.get("returnTo")).toBe("/courses");
  expect(back.searchParams.get("language")).toBe("en-GB");
  expect(await page.open()).toMatchObject({
    sentTo: null,
    problem: expect.stringMatching(/\S/u),
  });
  expect(await page.open()).toMatchObject({ problem: null });
});

it("sends a code once more to the address that got the last one", async () => {
  const site = await openSite();
  const page = ownPageIn(site, site.browser());
  await page.send(asha);
  await page.open();
  await page.send(null);
  expect((await site.emails()).map(({ to }) => to)).toEqual([asha, asha]);
  expect(await page.open()).toMatchObject({ sentTo: "a…@home.example" });
  const other = ownPageIn(site, site.browser());
  await other.send(null);
  expect(await other.open()).toMatchObject({ problem: expect.stringMatching(/\S/u) });
});

it("keeps custom email and Google sign-ins on the site when a path normalizes to two slashes", async () => {
  const returnTo = "/..//evil.example";
  const site = await openWithGoogle();
  const browser = site.browser();
  const page = ownPageIn(site, browser);
  const opened = await page.open(returnTo);
  expect(new URL(opened.returnTo ?? "", "https://school.example").host).toBe("school.example");

  const { to: google } = await page.google(returnTo);
  const back = await site.comeBack(browser, new URL(google ?? "").searchParams, {
    email: "asha@gmail.com",
  });
  expect(back.url.origin).toBe("https://school.example");
  expect(await site.currentId(visitorOf(browser))).toBeTypeOf("string");

  const other = ownPageIn(site, site.browser());
  await other.send(asha);
  const { to } = await other.check(await site.codeFor(asha), returnTo);
  expect(new URL(to ?? "")).toMatchObject({ protocol: "https:", host: "school.example" });
});

it("counts codes and guesses together with those of Pakshi's own page", async () => {
  const site = await openSite();
  const stranger = "198.51.100.9";
  const browser = site.browser(stranger);
  const page = ownPageIn(site, browser, stranger);
  const start = await browser.open("/pakshi/sign-in");
  for (let time = 0; time < 3; time++)
    await browser.submit(start, "/pakshi/sign-in", { email: asha });
  const sent = await Promise.all(Array.from({ length: 3 }, () => page.send("ASHA@home.example ")));
  expect(sent.filter((answer) => !("code" in answer))).toHaveLength(2);
  expect(await site.emails()).toHaveLength(5);

  const code = await site.codeFor(asha);
  const bad = code.startsWith("0") ? "11111111" : "00000000";
  const form = await browser.submit(start, "/pakshi/sign-in", { email: asha });
  expect(form.status).toBe(429);
  const guesses = await Promise.all(Array.from({ length: 6 }, () => page.check(bad)));
  expect(guesses.filter(({ code: why }) => why === "invalid")).toHaveLength(5);
  expect(await page.check(code)).toMatchObject(tooMany);

  const owner = site.browser();
  await signIn(site, owner, asha);
  expect(await site.currentId(visitorOf(owner))).toBeTypeOf("string");
});

it("allows only the ways that the site has chosen", async () => {
  for (const [way, other] of [
    ["google", "send"],
    ["email", "google"],
  ] as const) {
    const site = await openSite({ accounts: { signInWith: [way] } });
    const page = ownPageIn(site, site.browser());
    expect(await page.open()).toMatchObject({ ways: [way] });
    expect(await page[other](asha)).toMatchObject({ code: "invalid" });
  }
});

it("tells the site's own page nothing about who has an account", async () => {
  const site = await openSite({ accounts: { join: "invited" } });
  accountIn(await site.ask("accounts.add", { person: { email: asha }, invite: null }));
  const wayOf = async (email: string) => {
    const browser = site.browser();
    const page = ownPageIn(site, browser);
    const answers = [await page.send(email), await page.open(), await page.check("1")];
    return JSON.stringify(answers).replaceAll(email, "(address)");
  };
  expect(await wayOf("eve@home.example")).toBe(await wayOf(asha));
});

it("comes back to the site's own page when Google doesn't sign somebody in", async () => {
  const site = await openWithGoogle("invited", { signIn: "/welcome" });
  accountIn(
    await site.ask("accounts.add", { person: { email: "boss@old.example" }, invite: null }),
  );
  const comeAs = async (email: string) => {
    const browser = site.browser();
    const page = ownPageIn(site, browser);
    const { to } = await page.google("/courses");
    const back = await site.comeBack(browser, new URL(to ?? "").searchParams, { email });
    return { browser, page, back };
  };
  const stranger = await comeAs("eve@gmail.com");
  expect(stranger.back.url.pathname).toBe("/welcome");
  expect(stranger.back.url.searchParams.get("returnTo")).toBe("/courses");
  expect(await stranger.page.open()).toMatchObject({
    problem: expect.stringContaining("eve@gmail.com"),
  });

  // Google checked this address once, so its owner proves it again.
  const boss = await comeAs("boss@old.example");
  expect(boss.back.url.pathname).toBe("/welcome");
  expect(await boss.page.open()).toMatchObject({ sentTo: "boss@old.example" });
  await boss.page.check(await site.codeFor("boss@old.example"));
  expect(
    await site.ask("accounts.current", {}, { visitor: visitorOf(boss.browser) }),
  ).toMatchObject({
    ok: { email: "boss@old.example" },
  });
});

it("saves a visitor's own profile but rejects edits to identity and read-only fields", async () => {
  const site = await openSite({
    accounts: {
      fields: {
        voice: { kind: "text", optional: true },
        leader: { kind: "boolean", optional: true, visitor: "read" },
      },
    },
  });
  const computer = site.browser();
  await signIn(site, computer, asha);
  const visitor = visitorOf(computer);
  const save = (changes: { readonly [name: string]: string | boolean }) =>
    site.ask("accounts.save", { changes }, { visitor });
  expect(await save({ name: "Asha", voice: "Alto" })).toMatchObject({
    ok: { name: "Asha", voice: "Alto" },
  });
  for (const changes of [{ leader: true }, { email: "eve@home.example" }, { id: "1" }])
    expect(await save(changes)).toMatchObject({ refused: { code: "invalid" } });

  expect(await site.ask("accounts.current", {}, { visitor })).toMatchObject({
    ok: { name: "Asha", email: asha, voice: "Alto", leader: null },
  });
});

it("signs out just the selected device unless the visitor chooses all devices", async () => {
  const site = await openSite();
  const [computer, phone] = [site.browser(), site.browser()];
  await signIn(site, computer, asha);
  await signIn(site, phone, asha);
  const visitor = visitorOf(computer);
  const save = (changes: { name: string }) => site.ask("accounts.save", { changes }, { visitor });
  await site.ask("accounts.sign_out", { everywhere: false }, { visitor });
  expect(await save({ name: "Eve" })).toMatchObject({ refused: { code: "signed_out" } });
  expect(await site.currentId(visitorOf(phone))).not.toBeNull();
  await signIn(site, computer, asha);
  await site.ask("accounts.sign_out", { everywhere: true }, { visitor: visitorOf(computer) });
  expect(await site.currentId(visitorOf(phone))).toBeNull();
});

it("returns Google confirmation to the site's own protected sign-in page", async () => {
  const site = await openWithGoogle(
    "anyone",
    { signIn: "/welcome" },
    { turnstile: true, signInWith: ["google"] },
  );
  const browser = site.browser();
  const page = ownPageIn(site, browser);
  const { to } = await page.google("/courses");
  const email = "mira@old-company.example";
  const back = await site.comeBack(browser, new URL(to ?? "").searchParams, { email });
  expect(back.url.pathname).toBe("/welcome");
  expect(await page.open()).toMatchObject({ sentTo: email });
  expect(await page.send(asha)).toMatchObject({ code: "invalid" });
  expect(await page.send(null)).toMatchObject({ code: "invalid" });
  expect(await page.check(await site.codeFor(email), "/courses")).toEqual({
    to: "https://school.example/courses",
  });
});
