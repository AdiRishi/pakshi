import { day } from "@repo/definition/time";
import { assert, beforeAll, expect, it } from "vitest";

import { type Browser, type Page, textIn } from "../browser.ts";
import { openWithGoogle, simulateGoogle } from "../google.ts";
import { ownPageIn } from "../own-page.ts";
import { accountIn, openSite, signIn, visitorOf } from "../site.ts";

beforeAll(simulateGoogle);

const asha = "asha@home.example";
const signInPage = "/pakshi/sign-in";
const codePage = "/pakshi/sign-in/code";

it("returns to the course after verification and identifies the browser guest to installed modules", async () => {
  const site = await openSite();
  const browser = site.browser();
  browser.cookies.set("__Host-pakshi-guest", "guest-1");
  // Somebody else could have put this into the browser before.
  browser.cookies.set("__Host-pakshi-session", "planted");

  const done = await signIn(site, browser, " Asha@Home.example ", "/courses?page=2");
  expect(done.url.href).toBe("https://school.example/courses?page=2");
  // No script and no other address can read or set it.
  const cookie = done.headers
    .getSetCookie()
    .find((value) => value.startsWith("__Host-pakshi-session="));
  assert.isDefined(cookie);
  const [session, ...attributes] = cookie.split(/;\s*/u);
  expect(session).toMatch(/^__Host-pakshi-session=.+$/u);
  expect(attributes.toSorted()).toEqual([
    "HttpOnly",
    "Max-Age=34560000",
    "Path=/",
    "SameSite=Lax",
    "Secure",
  ]);
  const account = accountIn(
    await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }),
  );
  expect(account).toMatchObject({ email: asha, name: null });
  expect(
    await site.currentId({ session: "planted", guest: null, preview: null, address: null }),
  ).toBeNull();
  expect(site.moves).toContainEqual({ guest: "guest-1", account: account.id, email: asha });
  expect(await site.events()).toMatchObject([
    { name: "account.created", event: { account: { id: account.id, email: asha } } },
    { name: "account.joined", event: { account: { id: account.id, email: asha } } },
  ]);

  // This browser arrives without an existing guest ID.
  const other = site.browser();
  await signIn(site, other, "tom&asha@home.xn--p1ai");
  const tom = accountIn(await site.ask("accounts.current", {}, { visitor: visitorOf(other) }));
  expect(site.moves).toContainEqual({
    guest: expect.any(String),
    account: tom.id,
    email: "tom&asha@home.xn--p1ai",
  });

  const page = await browser.open("/pakshi/account");
  expect(page.html).toContain("Tom &amp; &lt;Asha&gt;");
  expect(page.headers.get("Cache-Control")).toBe("no-store");

  await browser.submit(page, "/pakshi/sign-out");
  expect(visitorOf(browser).session).toBeNull();
});

it("speaks the visitor's language on the pages and in the email, also one that the site brought", async () => {
  const texts = {
    ar: { "accounts.signIn": "أهلًا بك" },
    ur: { "accounts.mail.code": "{site} کے لیے آپ کا کوڈ {code} ہے" },
  };
  const site = await openSite({ languages: ["en", "ar", "ur"], texts });
  const ask = async (language: string) => {
    const browser = site.browser();
    browser.language = language;
    const page = await browser.open(signInPage);
    const code = await browser.submit(page, signInPage, { email: asha });
    return { page: page.html, code: code.html, subject: (await site.emails()).at(-1)?.subject };
  };
  const arabic = await ask("ar-EG,ar;q=0.9");
  expect(arabic.page).toContain('<html lang="ar" dir="rtl">');
  expect(arabic.page).toContain(">أهلًا بك</h1>");
  expect(arabic.code).toContain("أدخل");
  const phone = site.browser();
  const page = await phone.submit(await phone.open(signInPage), signInPage, { email: asha });
  const code = (await site.codeFor(asha)).replaceAll(
    /\d/gu,
    (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)] ?? "",
  );
  await phone.submit(page, codePage, { code });
  expect(await site.currentId(visitorOf(phone))).toBeTypeOf("string");
  expect((await ask("ur")).subject).toMatch(/کے لیے آپ کا کوڈ/u);
});

it("goes on in the language of the page that led there, until another page leads there", async () => {
  const site = await openSite();
  const browser = site.browser();
  const from = (path: string) => ({ headers: { Referer: `https://school.example${path}` } });
  const page = await browser.open(signInPage, from("/fr/courses"));
  expect(page.html).toContain('<html lang="fr"');
  const code = await browser.submit(page, signInPage, { email: asha });
  expect(code.html).toContain('<html lang="fr"');
  expect((await site.emails()).at(-1)?.text).toContain("Votre code");
  expect((await browser.open(signInPage, from("/pakshi/account"))).html).toContain('lang="fr"');
  expect((await browser.open(signInPage, from("/courses"))).html).toContain('lang="en-GB"');
  const back = `${signInPage}?returnTo=${encodeURIComponent("/fr/courses")}`;
  expect((await browser.open(back, from("/courses"))).html).toContain('lang="fr"');

  // Somebody only passes through the site's own page for signing in.
  const own = await openSite({ pages: { signIn: "/welcome" } });
  const visitor = own.browser();
  const { url } = await visitor.open("/pakshi/account", from("/fr/courses"));
  expect(url.pathname).toBe("/welcome");
  expect(url.searchParams.get("returnTo")).toBe("/pakshi/account");
  expect(url.searchParams.get("language")).toBe("fr");
  await visitor.open(signInPage, from("/welcome"));
  expect((await visitor.open(signInPage)).html).toContain('lang="fr"');
});

it("preserves the referring course query and uses the configured landing page for outside visits", async () => {
  const site = await openSite({ pages: { signIn: "/welcome", afterSignIn: "/desk" } });
  const browser = site.browser();
  const courses = "https://school.example/courses?page=2";
  const start = await browser.open(signInPage, { headers: { Referer: courses } });
  const code = await browser.submit(start, signInPage, { email: asha });
  const done = await browser.submit(code, codePage, { code: await site.codeFor(asha) });
  expect(done.url.href).toBe(courses);
  const desk = "https://school.example/desk";
  const external = site.browser();
  const arrival = await external.open(signInPage, {
    headers: { Referer: "https://mail.example/inbox" },
  });
  const sent = await external.submit(arrival, signInPage, { email: asha });
  expect((await external.submit(sent, codePage, { code: await site.codeFor(asha) })).url.href).toBe(
    desk,
  );

  const other = site.browser();
  const page = await other.open(await site.linkFor(asha));
  expect((await other.submit(page, codePage)).url.href).toBe(desk);
});

it("lets the owner finish on a second device once even after another request", async () => {
  const site = await openSite();
  const [computer, phone, stranger] = [
    site.browser(),
    site.browser("203.0.113.8"),
    site.browser("198.51.100.9"),
  ];
  const start = async (browser: typeof phone) =>
    browser.submit(await browser.open(signInPage), signInPage, { email: asha });
  const page = await start(computer);
  const code = await site.codeFor(asha);
  await start(stranger);
  await phone.submit(page, codePage, { code });
  expect(await site.currentId(visitorOf(phone))).toBeTypeOf("string");
  await stranger.submit(page, codePage, { code });
  expect(visitorOf(stranger).session).toBeNull();
});

it("stops a stranger after five guesses, also at once, and still lets the owner in", async () => {
  const site = await openSite();
  const [owner, stranger] = [site.browser(), site.browser("198.51.100.9")];
  const page = await owner.submit(await owner.open(signInPage), signInPage, { email: asha });
  const code = await site.codeFor(asha);
  const wrong = code.startsWith("0") ? "111 111" : "000 000";
  const tries = await Promise.all(
    Array.from({ length: 6 }, () => stranger.submit(page, codePage, { code: wrong })),
  );
  expect(tries.filter(({ status }) => status === 422)).toHaveLength(5);
  const late = await stranger.submit(page, codePage, { code });
  expect(late.status).toBe(429);
  expect(visitorOf(stranger).session).toBeNull();
  await owner.submit(page, codePage, { code });
  expect(await site.currentId(visitorOf(owner))).toBeTypeOf("string");

  // Nor does it help to try a few codes with each of many addresses.
  const others = await Promise.all(
    Array.from({ length: 46 }, (_, place) =>
      stranger.submit(page, codePage, { email: `guest${place}@home.example`, code: wrong }),
    ),
  );
  expect(others.filter(({ status }) => status === 422)).toHaveLength(45);
});

it("keeps the daily limit after the short wait and resets it the next day", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ clock });
  const stranger = site.browser("198.51.100.9");
  const page = await stranger.submit(await stranger.open(signInPage), signInPage, { email: asha });
  const guess = async () => (await stranger.submit(page, codePage, { code: "1" })).status;
  for (let round = 0; round < 2; round++) {
    for (let time = 0; time < 5; time++) expect(await guess()).toBe(422);
    expect(await guess()).toBe(429);
    clock.now += 16 * 60_000;
  }
  expect(await guess()).toBe(429);
  const owner = site.browser();
  await signIn(site, owner, asha);
  expect(await site.currentId(visitorOf(owner))).toBeTypeOf("string");
  clock.now += 86_400_000;
  expect(await guess()).toBe(422);
});

it("forgets whoever never answered the site's questions, and doesn't count them as signed in", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ clock, accounts: { fields: { school: { kind: "text" } } } });
  await site.tick();
  const browser = site.browser();
  await signIn(site, browser, asha);
  expect(visitorOf(browser).session).not.toBeNull();
  expect(await site.currentId(visitorOf(browser))).toBeNull();
  // Whoever comes back has another day for the questions.
  clock.now += 23 * 3_600_000;
  await signIn(site, site.browser(), asha);
  clock.now += 2 * 3_600_000;
  await site.tick();
  const everybody = { search: null, limit: 10, cursor: null };
  expect(await site.ask("accounts.list", everybody)).toMatchObject({ ok: { items: [] } });
  const details = "/pakshi/sign-in/details";
  expect((await browser.open(details)).status).toBe(200);
  // So nothing may be put down for them, such as a bill that the business writes to this address.
  expect(await site.provenOwnerOf(asha)).toBeNull();
  clock.now += 24 * 3_600_000;
  await site.tick();
  expect((await browser.open(details)).status).toBe(410);
  expect(await site.events()).toEqual([]);

  // Once they have bought something, they stay, also if they leave at the questions again.
  await signIn(site, site.browser(), asha);
  const id = await site.findOrAdd({ email: asha, name: null, phone: null, language: null });
  await signIn(site, site.browser(), asha);
  clock.now += 3 * 86_400_000;
  await site.tick();
  expect((await site.call("accounts.list", everybody)).items).toMatchObject([{ id, email: asha }]);
});

it("keeps an account added by the site while the visitor was answering sign-in questions", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ clock, accounts: { fields: { school: { kind: "text" } } } });
  await site.tick();
  const browser = site.browser();
  const details = await signIn(site, browser, asha);
  expect(details.url.pathname).toBe("/pakshi/sign-in/details");

  const person = { email: asha, name: "Asha", school: "Hill Road" };
  const { id } = await site.call("accounts.add", { person, invite: null });
  clock.now += 3 * day;
  await site.tick();

  expect(await site.call("accounts.get", { by: { id } })).toMatchObject({ ...person, id });
  expect(await site.currentId(visitorOf(browser))).toBeNull();
  await browser.open(signInPage);
  expect(await site.currentId(visitorOf(browser))).toBe(id);
  expect((await site.events()).map(({ name }) => name)).toEqual([
    "account.created",
    "account.joined",
  ]);
});

it("keeps an enabled account in People when an earlier sign-in still looks unfinished", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ clock });
  await site.tick();
  const person = { email: asha, name: "Asha" };
  const { id } = await site.call("accounts.add", { person, invite: null });
  await site.rows("UPDATE accounts SET unfinished_since = ? WHERE id = ?", clock.now, id);
  clock.now += 3 * day;
  await site.tick();
  const people = await site.call("accounts.list", { search: null, limit: 10, cursor: null });
  expect(people.items).toMatchObject([{ id, email: asha }]);
});

it("keeps the visitor on the site after signing in with an external return address", async () => {
  const site = await openSite();
  const done = await signIn(site, site.browser(), asha, "https://other.example/courses");
  expect(done.url.href).toBe("https://school.example/");
});

it("refuses a form that another site sends", async () => {
  const site = await openSite();
  const browser = site.browser();
  const body = new URLSearchParams({ email: asha });
  for (const from of ["https://evil.example", "null"]) {
    const page = await browser.open(signInPage, {
      method: "POST",
      body,
      headers: { Origin: from },
    });
    expect(page.status).toBe(403);
  }
  expect(await site.emails()).toEqual([]);
});

it("signs in with a link from the command line, once, and after the site's own questions", async () => {
  const site = await openSite({ accounts: { fields: { school: { kind: "text" } } } });
  const link = await site.linkFor("Asha@Home.example");
  // A preview in a chat opens it too, and must not use it up.
  await site.browser().open(link);
  const browser = site.browser();
  const page = await browser.open(link);
  expect(page.html).toContain(asha);
  const details = await browser.submit(page, codePage);
  expect(details.html).toContain(asha);
  const done = await browser.submit(details, "/pakshi/sign-in/details", {
    "field.school": "Hill Road",
  });
  expect(done.url.href).toBe("https://school.example/");
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: { email: asha, school: "Hill Road" },
  });

  const late = site.browser();
  await late.submit(page, codePage);
  expect(visitorOf(late).session).toBeNull();
  await site.linkFor(asha);
  const account = accountIn(
    await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }),
  );
  const { version } = await site.call("accounts.open", { id: account.id });
  const { data } = await site.call("accounts.copy", { id: account.id, version });
  expect(data["activity"]).toContainEqual(expect.objectContaining({ operation: "accounts.link" }));

  await site.deploy({ join: "invited" });
  expect(await site.linkFor("ravi@home.example")).not.toMatch(/^https:/u);
});

it("signs nobody in with a link that the site didn't make", async () => {
  const site = await openSite();
  const eve = "eve@bad.example";
  const stranger = site.browser("198.51.100.9");
  await stranger.submit(await stranger.open(signInPage), signInPage, { email: eve });
  const own = new URLSearchParams({ email: eve, code: await site.codeFor(eve) });
  const { searchParams } = new URL(await site.linkFor(asha));
  for (const proof of ["", searchParams.get("proof") ?? ""]) {
    own.set("proof", proof);
    const page = await site.browser().open(`${signInPage}/link?${own.toString()}`);
    expect(page.status).toBe(410);
    expect(page.forms.map(({ action }) => action)).toEqual([signInPage]);
  }
});

it("ends the session of somebody who leaves before they answer the site's questions", async () => {
  const site = await openSite({ accounts: { fields: { school: { kind: "text" } } } });
  const browser = site.browser();
  await signIn(site, browser, asha);
  await browser.submit(await browser.open("/pakshi/sign-out"), "/pakshi/sign-out");
  const restart = await browser.open("/pakshi/sign-in/details");
  expect(restart.status).toBe(410);
  expect(restart.forms.map(({ action }) => action)).toContain(signInPage);
});

it("tells a stranger on an invited-only site nothing, except by email", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ clock, accounts: { join: "invited" } });
  accountIn(await site.ask("accounts.add", { person: { email: asha }, invite: null }));
  const sent: Awaited<ReturnType<typeof site.emails>>[number][] = [];
  const wayOf = async (email: string) => {
    const browser = site.browser();
    const code = await browser.submit(await browser.open(signInPage), signInPage, { email });
    sent.push(...(await site.emails()).slice(-1));
    const wrong = await browser.submit(code, codePage, { code: "1" });
    clock.now += 11 * 60_000;
    const late = await browser.submit(code, codePage, { code: "1" });
    const seen = ({ url, status, html, forms }: Page) => ({
      path: url.pathname,
      status,
      actions: forms.map(({ action }) => action),
      text: html.replaceAll(/<[^>]+>/gu, "").replaceAll(email, "(address)"),
    });
    return [seen(code), seen(wrong), seen(late)];
  };
  expect(await wayOf("eve@home.example")).toEqual(await wayOf(asha));

  const [toEve, toAsha] = sent;
  expect(toAsha?.to).toBe(asha);
  expect(toAsha?.text).toMatch(/\n\d{4} \d{4}\n/u);
  expect(toEve?.to).toBe("eve@home.example");
  expect(toEve?.text).toMatch(/\S/u);
  expect(toEve?.text).not.toMatch(/\d{4} \d{4}/u);
  expect(await site.ask("accounts.get", { by: { email: "eve@home.example" } })).toEqual({
    ok: null,
  });
});

it("doesn't let anybody fill a mailbox, or keep its owner out from one place", async () => {
  const site = await openSite();
  const askFrom = async (address: string, times: number) => {
    const browser = site.browser(address);
    const page = await browser.open(signInPage);
    for (let time = 0; time < times; time++)
      await browser.submit(page, signInPage, { email: asha });
  };
  await askFrom("2001:db8:1:1::1", 3);
  // The same customer of the same provider, with another address.
  await askFrom("2001:db8:1:1:ffff::2", 3);
  expect(await site.emails()).toHaveLength(5);

  const done = await signIn(site, site.browser("203.0.113.7"), asha, "/courses");
  expect(done.url.pathname).toBe("/courses");

  for (let place = 1; place <= 5; place++) await askFrom(`198.51.100.${place}`, 5);
  expect(await site.emails()).toHaveLength(30);
});

it("says the same to everybody when strangers ask for too many codes, and sends one only to accounts", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ codesADay: 404, clock });
  const home = site.browser();
  await signIn(site, home, asha);
  // Leave 300 codes unanswered across three networks, with two ordinary deliveries still available.
  for (let network = 1; network <= 3; network++) {
    const address = `198.51.${network}.1`;
    const page = ownPageIn(site, site.browser(address), address);
    for (let one = 0; one < 100; one++) await page.send(`pupil${network}-${one}@school.example`);
  }
  expect(await site.emails()).toHaveLength(301);
  const newcomer = "newcomer@home.example";
  const ask = async (email: string, browser = site.browser("192.0.2.9")) => {
    const page = await browser.submit(await browser.open(signInPage), signInPage, { email });
    expect(page.status).toBe(200);
    return { page, text: (await textIn(page, "body")).replaceAll(email, "(address)") };
  };
  const known = await ask(asha);
  expect((await ask(newcomer)).text).toEqual(known.text);
  expect(known.text).toContain("60 minutes");
  expect((await site.emails(301)).map(({ to }) => to)).toEqual([asha]);
  await home.submit(await home.open("/pakshi/account"), "/pakshi/sign-out");
  const rescue = await ask(asha, home);
  expect(rescue.text).not.toContain("60 minutes");
  expect(await site.emails(302)).toMatchObject([{ to: asha }]);
  await home.submit(rescue.page, codePage, { code: await site.codeFor(asha) });
  expect(await site.currentId(visitorOf(home))).toBeTypeOf("string");

  clock.now += 61 * 60_000;
  const visitor = site.browser("192.0.2.9");
  const reopened = await ask(newcomer, visitor);
  expect(reopened.text).toEqual(rescue.text);
  expect(await site.emails(303)).toMatchObject([{ to: newcomer }]);
  await visitor.submit(reopened.page, codePage, { code: await site.codeFor(newcomer) });
  expect(await site.currentId(visitorOf(visitor))).toBeTypeOf("string");
});

it("releases a place for another pupil when a sign-in completes on a full school network", async () => {
  const site = await openSite();
  const pupil = site.browser();
  const page = await pupil.submit(await pupil.open(signInPage), signInPage, { email: asha });
  const code = await site.codeFor(asha);
  const waiting = ownPageIn(site, site.browser());
  for (let one = 0; one < 99; one++) await waiting.send(`waiting${one}@school.example`);
  expect(await site.emails()).toHaveLength(100);
  const next = "next@school.example";
  expect(await waiting.send(next)).toMatchObject({ code: "too_many" });
  await pupil.submit(page, codePage, { code });
  expect(await site.currentId(visitorOf(pupil))).toBeTypeOf("string");
  await waiting.send(next);
  expect(await site.emails(100)).toMatchObject([{ to: next }]);
});

it("keeps codes for those who had an account before, also if a stranger types every one of theirs", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ codesADay: 12, clock });
  await signIn(site, site.browser(), asha);
  clock.now += 25 * 3_600_000;
  // One mailbox and one network, whatever is typed.
  for (let round = 0; round < 5; round++)
    await signIn(site, site.browser("198.51.100.1"), "eve@far.example");
  const eve = site.browser("198.51.100.1");
  const again = await eve.submit(await eve.open(signInPage), signInPage, {
    email: "eve@far.example",
  });
  expect(again.status).toBe(429);
  const theirs = (await site.emails()).filter(({ to }) => to === "eve@far.example");
  expect(theirs).toHaveLength(5);
  // Any number of addresses, in many networks.
  for (let one = 0; one < 4; one++)
    await signIn(site, site.browser(`198.51.${one}.1`), `eve${one}@far.example`);
  const before = await site.emails();
  expect(before).toHaveLength(10);
  const newcomer = site.browser("192.0.2.9");
  await signIn(site, newcomer, "newcomer@home.example");
  expect(await site.currentId(visitorOf(newcomer))).toBeNull();
  const owner = site.browser("192.0.2.1");
  await signIn(site, owner, asha);
  expect(await site.currentId(visitorOf(owner))).toBeTypeOf("string");
  expect((await site.emails()).slice(before.length).map(({ to }) => to)).toEqual([asha]);
});

it("sends an account three of the last codes of a day, so nobody uses them up with some accounts", async () => {
  const clock = { now: Date.now() };
  const site = await openSite({ codesADay: 24, clock });
  const home = "203.0.113.7";
  await signIn(site, site.browser(home), asha);
  const eve = site.browser("198.51.100.1");
  await signIn(site, eve, "eve@far.example");
  await eve.submit(await eve.open("/pakshi/account"), "/pakshi/sign-out");
  clock.now += 25 * 3_600_000;
  const waiting = ownPageIn(site, site.browser());
  for (let one = 0; one < 18; one++) await waiting.send(`eve${one}@far.example`);
  const before = (await site.emails()).length;
  expect(before).toBe(20);
  const since = async () => (await site.emails(before)).map(({ to }) => to);

  const ask = async (browser: Browser, email: string) =>
    (await browser.submit(await browser.open(signInPage), signInPage, { email })).html;
  const pages: string[] = [];
  for (let time = 0; time < 5; time++)
    pages.push((await ask(eve, "eve@far.example")).replaceAll(/<[^>]+>/gu, ""));
  expect(await since()).toEqual(["eve@far.example", "eve@far.example", "eve@far.example"]);
  expect(pages[4]).toBe(pages[0]);

  // Strangers get two of the owner's. The third is for a place where they have signed in.
  for (let place = 1; place <= 5; place++) await ask(site.browser(`192.0.2.${place}`), asha);
  expect((await since()).filter((to) => to === asha)).toHaveLength(2);
  const owner = site.browser(home);
  await signIn(site, owner, asha);
  expect(await site.currentId(visitorOf(owner))).toBeTypeOf("string");
});

it("stops a browser that asks for the codes of many accounts, also where each has signed in", async () => {
  const site = await openSite();
  const browser = site.browser();
  const emails = Array.from({ length: 9 }, (_, one) => `eve${one}@far.example`);
  for (const email of emails) {
    await signIn(site, browser, email);
    await browser.submit(await browser.open("/pakshi/account"), "/pakshi/sign-out");
  }
  const before = (await site.emails()).length;
  for (const email of emails)
    for (let time = 0; time < 5; time++)
      await browser.submit(await browser.open(signInPage), signInPage, { email });
  expect((await site.emails()).slice(before)).toHaveLength(40);
});

it("still lets somebody in at home after strangers have used up the codes of their address", async () => {
  const guidance = "Try again from your usual browser or network.";
  const site = await openSite({
    clock: { now: Date.now() },
    texts: { "en-GB": { "accounts.onlyFromHere": guidance } },
  });
  const home = "203.0.113.7";
  const member = site.browser(home);
  await signIn(site, member, asha);
  const id = await site.currentId(visitorOf(member));
  assert.isString(id);
  const ask = async (address: string) => {
    const browser = site.browser(address);
    return browser.submit(await browser.open(signInPage), signInPage, { email: asha });
  };
  for (let place = 1; place <= 6; place++)
    for (let time = 0; time < 5; time++) await ask(`198.51.100.${place}`);
  const before = (await site.emails()).length;
  const stranger = await ask("192.0.2.1");
  expect(stranger.status).toBe(200);
  const message = await textIn(stranger, "body");
  expect(message).toContain(guidance);
  expect(await site.emails()).toHaveLength(before);

  const owner = site.browser(home);
  await signIn(site, owner, asha);
  expect(await site.currentId(visitorOf(owner))).toBe(id);
  expect(await site.emails(before)).toMatchObject([{ to: asha }]);

  const again = await ask("192.0.2.1");
  expect(again.status).toBe(stranger.status);
  expect(await textIn(again, "body")).toBe(message);
  expect(await site.emails(before + 1)).toEqual([]);
});

it("lets the owner in with the code that they hold after strangers have guessed", async () => {
  const site = await openSite();
  await signIn(site, site.browser(), asha);
  const owner = site.browser();
  const page = await owner.submit(await owner.open(signInPage), signInPage, { email: asha });
  const code = await site.codeFor(asha);
  const wrong = code.startsWith("0") ? "111 111 11" : "000 000 00";
  for (let place = 1; place <= 6; place++)
    for (let time = 0; time < 5; time++)
      await site.browser(`198.51.100.${place}`).submit(page, codePage, { code: wrong });
  expect((await site.browser("192.0.2.1").submit(page, codePage, { code })).status).toBe(429);
  await owner.submit(page, codePage, { code });
  expect(await site.currentId(visitorOf(owner))).toBeTypeOf("string");
});

it("signs in with Google, in the browser that went there, and as the person who ordered before", async () => {
  const site = await openWithGoogle();
  const email = "asha@gmail.com";
  const id = await site.findOrAdd({ email, name: null, phone: "5123 4567", language: null });
  const browser = site.browser();
  expect((await site.comeWithGoogle(browser, "Asha@gmail.com")).url.pathname).toBe("/courses");
  expect(await site.currentId(visitorOf(browser))).toBe(id);
  const again = site.browser();
  await site.comeWithGoogle(again, email);
  expect(await site.currentId(visitorOf(again))).toBe(id);

  // Another browser that opens the address with this answer isn't signed in.
  const [hers, thief] = [site.browser(), site.browser()];
  const sent = await site.goToGoogle(hers);
  await site.comeBack(thief, sent, { email });
  expect(visitorOf(thief).session).toBeNull();
  expect(await site.currentId(visitorOf(thief))).toBeNull();
});

it("asks for a code where Google can't be sure of an address, for a known person and a new one", async () => {
  const site = await openWithGoogle();
  const known = "boss@old-company.example";
  await signIn(site, site.browser(), known);
  for (const email of [known, "mira@old-company.example"]) {
    const browser = site.browser();
    const page = await site.comeWithGoogle(browser, email);
    expect(visitorOf(browser).session).toBeNull();
    const done = await browser.submit(page, codePage, { code: await site.codeFor(email) });
    expect(done.url.pathname).toBe("/courses");
  }
  const browser = site.browser();
  await site.comeWithGoogle(browser, "eve@new-company.example", "new-company.example");
  expect(visitorOf(browser).session).not.toBeNull();
});

it("lets nobody in with Google on an invited site who only ordered or is a stranger", async () => {
  const site = await openWithGoogle("invited");
  const id = await site.findOrAdd({
    email: "ines@gmail.com",
    name: "Ines",
    phone: null,
    language: null,
  });
  for (const email of ["ines@gmail.com", "eve@gmail.com"]) {
    const browser = site.browser();
    const page = await site.comeWithGoogle(browser, email);
    expect(page).toMatchObject({ status: 403, html: expect.stringContaining(email) });
    expect(visitorOf(browser).session).toBeNull();
  }
  // So staff can still correct the address.
  expect(await site.provenOwnerOf("ines@gmail.com")).toBeNull();
  await site.ask("accounts.add", { person: { email: "ines@gmail.com" }, invite: null });
  const browser = site.browser();
  await site.comeWithGoogle(browser, "ines@gmail.com");
  expect(await site.currentId(visitorOf(browser))).toBe(id);
  expect(await site.provenOwnerOf("Ines@gmail.com")).toBe(id);
});

it("believes Google about a company's address only if Google names the company, each time", async () => {
  const site = await openWithGoogle({ domains: ["acme.example"] });
  const email = "ann@acme.example";
  const isIn = async (who: string, hd?: string, sub?: string) => {
    const browser = site.browser();
    const page = await site.comeWithGoogle(browser, who, hd, sub);
    return { page, browser, isIn: (await site.currentId(visitorOf(browser))) !== null };
  };
  expect(await isIn(email, "acme.example")).toMatchObject({ isIn: true });
  // The same Google account after she has left, and other companies that wrote this address down.
  for (const hd of [undefined, "evil.example"]) {
    const { page, browser, isIn: isAtOnce } = await isIn(email, hd);
    expect(isAtOnce).toBe(false);
    const done = await browser.submit(page, codePage, { code: await site.codeFor(email) });
    expect(done.url.pathname).toBe("/courses");
  }
  const stranger = await isIn("eve@evil.example", "evil.example");
  expect(stranger).toMatchObject({ isIn: false, page: { status: 403 } });
  expect(await isIn("eve@gmail.com")).toMatchObject({ isIn: false });
  // Her Google account has gone with her to another company.
  const moved = await isIn("ann@evil.example", "evil.example", `google-${email}`);
  expect(moved).toMatchObject({ isIn: false, page: { status: 403 } });
  // Whom staff invited from outside comes with any address.
  const tutor = "tutor@home.example";
  await site.ask("accounts.add", { person: { email: tutor }, invite: null });
  expect(await isIn(tutor, "home.example")).toMatchObject({ isIn: true });
  expect(await isIn("tutor@new.example", "new.example", `google-${tutor}`)).toMatchObject({
    isIn: true,
  });
});

it("confirms only the address returned by Google on a protected Google-only site", async () => {
  const site = await openWithGoogle("anyone", {}, { turnstile: true, signInWith: ["google"] });
  const browser = site.browser();
  const email = "mira@old-company.example";
  const confirmation = await site.comeWithGoogle(browser, email);
  expect(confirmation.forms.map((form) => form.action)).not.toContain(signInPage);
  await browser.open(signInPage, { method: "POST", body: new URLSearchParams({ email: asha }) });
  expect((await site.emails()).map(({ to }) => to)).toEqual([email]);
  const done = await browser.submit(confirmation, codePage, { code: await site.codeFor(email) });
  expect(done.url.pathname).toBe("/courses");
  expect(visitorOf(browser).session).not.toBeNull();
});
