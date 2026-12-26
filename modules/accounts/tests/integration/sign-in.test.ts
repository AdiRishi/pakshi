import { afterEach, expect, it, vi } from "vitest";

import type { Browser, Page } from "../browser.ts";
import { openWithGoogle } from "../google.ts";
import { accountIn, openSite, signIn, visitorOf } from "../site.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const asha = "asha@home.example";
const signInPage = "/pakshi/sign-in";
const codePage = "/pakshi/sign-in/code";

it("signs somebody in with a code, and brings them and their cart back", async () => {
  const site = await openSite();
  const browser = site.browser();
  browser.cookies.set("__Host-pakshi-guest", "guest-1");
  // Somebody else could have put this into the browser before.
  browser.cookies.set("__Host-pakshi-session", "planted");
  await site.rows("INSERT INTO carts VALUES ('guest-1')");

  const done = await signIn(site, browser, " Asha@Home.example ", "/courses?page=2");
  expect(done.url.href).toBe("https://school.example/courses?page=2");
  // No script and no other address can read or set it.
  expect(done.headers.getSetCookie()).toContainEqual(
    expect.stringMatching(
      /^__Host-pakshi-session=[^;]+; Max-Age=34560000; Path=\/; HttpOnly; Secure; SameSite=Lax$/u,
    ),
  );
  const account = accountIn(
    await site.ask("accounts.current", {}, { visitor: visitorOf(browser) }),
  );
  expect(account).toMatchObject({ email: asha, name: null });
  expect(
    await site.currentId({ session: "planted", guest: null, preview: null, address: null }),
  ).toBeNull();
  expect(await site.rows("SELECT owner FROM carts")).toEqual([{ owner: account.id }]);
  expect(await site.events()).toMatchObject([
    { name: "account.created", event: { account: { email: asha } } },
    { name: "account.joined", event: { account: { email: asha } } },
  ]);

  // What waits for an address moves in a browser without a cookie too.
  await site.rows("INSERT INTO carts VALUES ('tom&asha@home.xn--p1ai')");
  const other = site.browser();
  await signIn(site, other, "tom&asha@home.xn--p1ai");
  const tom = accountIn(await site.ask("accounts.current", {}, { visitor: visitorOf(other) }));
  expect(await site.rows("SELECT owner FROM carts")).toContainEqual({ owner: tom.id });
  expect(visitorOf(other).session).not.toBeNull();
  const third = site.browser();
  for (const email of ["josé@home.example", "aſha@home.example"]) {
    const refused = await third.submit(await third.open(signInPage), signInPage, { email });
    expect(refused.html).toContain("Write an email address");
  }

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
  expect(visitorOf(phone).session).not.toBeNull();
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
  expect(url.pathname + url.search).toBe("/welcome?returnTo=%2Fpakshi%2Faccount&language=fr");
  await visitor.open(signInPage, from("/welcome"));
  expect((await visitor.open(signInPage)).html).toContain('lang="fr"');

  // The browser asks for the same one, so there is nothing to remember.
  const other = site.browser();
  await other.open(signInPage, from("/courses"));
  expect([...other.cookies.keys()].join()).not.toContain("language");
});

it("brings somebody back who followed a link without returnTo", async () => {
  const site = await openSite();
  const from = "https://school.example/courses?page=2";
  const page = await site.browser().open(signInPage, { headers: { Referer: from } });
  expect(page.forms[0]?.values).toContainEqual(["returnTo", from]);
});

it("starts on the page that the site names, for somebody who came from none of its pages", async () => {
  const site = await openSite({ pages: { signIn: "/welcome", afterSignIn: "/desk" } });
  const open = (from: string) => site.browser().open(signInPage, { headers: { Referer: from } });
  const desk = "https://school.example/desk";
  expect((await open("https://mail.example/inbox")).forms[0]?.values).toContainEqual([
    "returnTo",
    desk,
  ]);
  const courses = "https://school.example/courses";
  expect((await open(courses)).forms[0]?.values).toContainEqual(["returnTo", courses]);

  const browser = site.browser();
  const code = await browser.submit(await browser.open(signInPage), signInPage, { email: asha });
  const done = await browser.submit(code, codePage, { code: await site.codeFor(asha) });
  expect(done.url.href).toBe(desk);

  const other = site.browser();
  const page = await other.open(await site.linkFor(asha));
  expect((await other.submit(page, codePage)).url.href).toBe(desk);
});

it("accepts a code from any browser, once and for ten minutes, whoever else asks for one", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T09:00:00Z") });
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
  expect(visitorOf(phone).session).not.toBeNull();
  await stranger.submit(page, codePage, { code });
  expect(visitorOf(stranger).session).toBeNull();

  const later = await start(computer);
  const next = await site.codeFor(asha);
  vi.setSystemTime(new Date("2027-01-01T09:10:01Z"));
  expect((await computer.submit(later, codePage, { code: next })).status).toBe(422);
  expect(visitorOf(computer).session).toBeNull();
});

it("makes a new code after ten minutes, however often somebody asks", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T09:00:00Z") });
  const site = await openSite();
  const browser = site.browser();
  const askAt = async (time: string) => {
    vi.setSystemTime(new Date(`2027-01-01T${time}Z`));
    const page = await browser.submit(await browser.open(signInPage), signInPage, { email: asha });
    return { page, code: await site.codeFor(asha) };
  };
  const first = await askAt("09:00:00");
  expect((await askAt("09:09:30")).code).toBe(first.code);
  const { page, code } = await askAt("09:10:30");
  expect(code).not.toBe(first.code);
  await browser.submit(page, codePage, { code: first.code });
  expect(visitorOf(browser).session).toBeNull();
  await browser.submit(page, codePage, { code });
  expect(visitorOf(browser).session).not.toBeNull();
});

it("stops a stranger after five guesses, also at once, and still lets the owner in", async () => {
  const site = await openSite();
  const [owner, stranger] = [site.browser(), site.browser("198.51.100.9")];
  const page = await owner.submit(await owner.open(signInPage), signInPage, { email: asha });
  const code = await site.codeFor(asha);
  const wrong = code.startsWith("0") ? "111 111" : "000 000";
  const tries = await Promise.all(
    Array.from({ length: 20 }, () => stranger.submit(page, codePage, { code: wrong })),
  );
  expect(tries.filter(({ status }) => status === 422)).toHaveLength(5);
  const late = await stranger.submit(page, codePage, { code });
  expect(late.html).toContain("There were too many wrong codes.");
  expect(visitorOf(stranger).session).toBeNull();
  await owner.submit(page, codePage, { code });
  expect(visitorOf(owner).session).not.toBeNull();

  // Nor does it help to try a few codes with each of many addresses.
  const others = await Promise.all(
    Array.from({ length: 60 }, (_, place) =>
      stranger.submit(page, codePage, { email: `guest${place}@home.example`, code: wrong }),
    ),
  );
  expect(others.filter(({ status }) => status === 422)).toHaveLength(45);
});

it("lets the owner in after a stranger has guessed all day from one place", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T09:00:00Z") });
  const site = await openSite();
  const stranger = site.browser("198.51.100.9");
  const page = await stranger.submit(await stranger.open(signInPage), signInPage, { email: asha });
  const guess = async () => (await stranger.submit(page, codePage, { code: "1" })).html;
  const said: string[] = [];
  for (let quarter = 0; quarter < 8; quarter++) {
    vi.setSystemTime(new Date(Date.UTC(2027, 0, 1, 9, quarter * 16)));
    for (let time = 0; time < 5; time++) await guess();
    said.push(await guess());
  }
  expect(said[0]).toContain("Wait 15 minutes");
  expect(said.at(-1)).toContain("Wait 23 hours");

  const owner = site.browser();
  await signIn(site, owner, asha);
  expect(visitorOf(owner).session).not.toBeNull();
});

it("has nothing in the database that signs somebody in", async () => {
  const site = await openSite();
  const browser = site.browser();
  await signIn(site, browser, asha);
  await browser.submit(await browser.open("/pakshi/account"), "/pakshi/sign-out");
  await signIn(site, browser, asha);
  const waiting = site.browser();
  await waiting.submit(await waiting.open(signInPage), signInPage, { email: "ravi@home.example" });
  const code = (await site.codeFor("ravi@home.example")).replace(" ", "");
  const codes = await site.rows("SELECT * FROM accounts_codes");
  expect(codes).toHaveLength(1);
  expect(JSON.stringify(codes)).not.toContain(code);

  const [{ token = "" } = {}] = await site.rows("SELECT token FROM accounts_sessions");
  const { session } = visitorOf(browser);
  expect(session).toContain(String(token));
  for (const planted of [token, `${String(token)}.${String(token)}`])
    expect(await site.currentId({ ...visitorOf(browser), session: String(planted) })).toBeNull();
});

it("forgets whoever never answered the site's questions, and doesn't count them as signed in", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T09:00:00Z") });
  const site = await openSite({ accounts: { fields: { school: { kind: "text" } } } });
  await site.tick();
  const browser = site.browser();
  await signIn(site, browser, asha);
  expect(visitorOf(browser).session).not.toBeNull();
  expect(await site.currentId(visitorOf(browser))).toBeNull();
  // Whoever comes back has another day for the questions.
  vi.setSystemTime(new Date("2027-01-02T08:00:00Z"));
  await signIn(site, site.browser(), asha);
  vi.setSystemTime(new Date("2027-01-02T10:00:00Z"));
  await site.tick();
  const everybody = { search: null, limit: 10, cursor: null };
  expect(await site.ask("accounts.list", everybody)).toMatchObject({ ok: { items: [] } });
  const count = () => site.rows("SELECT count(*) AS people FROM accounts");
  expect(await count()).toEqual([{ people: 1 }]);
  // So nothing may be put down for them, such as a bill that the business writes to this address.
  expect(await site.provenOwnerOf(asha)).toBeNull();
  vi.setSystemTime(new Date("2027-01-03T09:00:00Z"));
  await site.tick();
  expect(await count()).toEqual([{ people: 0 }]);
  expect(await site.events()).toEqual([]);

  // Once they have bought something, they stay, also if they leave at the questions again.
  await signIn(site, site.browser(), asha);
  const id = await site.findOrAdd({ email: asha, name: null, phone: null, language: null });
  await signIn(site, site.browser(), asha);
  vi.setSystemTime(new Date("2027-01-06T09:00:00Z"));
  await site.tick();
  expect(await site.rows("SELECT id FROM accounts")).toEqual([{ id }]);
});

it.each([
  "https://evil.example/courses",
  "//evil.example",
  "/\\evil.example",
  "/..//evil.example",
  "javascript:alert(1)",
  "https://school.example@evil.example/",
  "blob:https://school.example/courses",
])("never leads to another site, as in returnTo=%s", async (returnTo) => {
  const site = await openSite();
  const done = await signIn(site, site.browser(), asha, returnTo);
  expect(done.status).toBe(303);
  expect(`${done.url.protocol}//${done.url.host}`).toBe("https://school.example");
});

it("keeps the code of an email that failed out of the database", async () => {
  for (const refusesEmails of ["E_DAILY_LIMIT_EXCEEDED", "E_RECIPIENT_SUPPRESSED"]) {
    const site = await openSite({ refusesEmails });
    const browser = site.browser();
    const email = `${refusesEmails.toLowerCase()}@home.example`;
    await browser.submit(await browser.open("/pakshi/sign-in"), "/pakshi/sign-in", { email });
    await site.settle();
    const [failed] = await site.rows(
      `SELECT * FROM pakshi_jobs_failed WHERE payload LIKE '%${email}%'`,
    );
    expect(failed?.payload).toBe(JSON.stringify({ to: email }));
  }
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
  expect(await site.rows("SELECT operation FROM pakshi_activity")).toEqual([
    { operation: "accounts.link" },
  ]);

  await site.deploy({ join: "invited" });
  expect(await site.linkFor("ravi@home.example")).toContain("can't sign in at Tom");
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
  expect(await site.rows("SELECT * FROM accounts_sessions")).toEqual([]);
});

it("tells a stranger on an invited-only site nothing, except by email", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T09:00:00Z") });
  const site = await openSite({ accounts: { join: "invited" } });
  accountIn(await site.ask("accounts.add", { person: { email: asha }, invite: null }));
  const sent: Awaited<ReturnType<typeof site.emails>>[number][] = [];
  const wayOf = async (email: string) => {
    const browser = site.browser();
    const code = await browser.submit(await browser.open(signInPage), signInPage, { email });
    sent.push(...(await site.emails()).slice(-1));
    const wrong = await browser.submit(code, codePage, { code: "1" });
    vi.setSystemTime(Date.now() + 11 * 60_000);
    const late = await browser.submit(code, codePage, { code: "1" });
    const seen = ({ url, status, html }: Page) => [
      url.pathname,
      status,
      html.replaceAll(email, "(address)").replaceAll(/nonce="[^"]+"/gu, ""),
    ];
    return [seen(code), seen(wrong), seen(late)];
  };
  expect(await wayOf("eve@home.example")).toEqual(await wayOf(asha));

  const [toEve, toAsha] = sent;
  expect(toAsha?.text).toMatch(/\n\d{4} \d{4}\n/u);
  expect(toEve?.to).toBe("eve@home.example");
  expect(toEve?.text).toContain("There is no account for this address");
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
  await askFrom("2001:db8:1:1::1", 6);
  // The same customer of the same provider, with another address.
  await askFrom("2001:db8:1:1:ffff::2", 6);
  expect(await site.emails()).toHaveLength(5);

  const done = await signIn(site, site.browser("203.0.113.7"), asha, "/courses");
  expect(done.url.pathname).toBe("/courses");

  for (let place = 1; place <= 8; place++) await askFrom(`198.51.100.${place}`, 5);
  expect(await site.emails()).toHaveLength(30);
});

it("says the same to everybody when strangers ask for too many codes, and sends one only to accounts", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-04T07:00:00Z") });
  // Newcomers get 330 of these in a day.
  const site = await openSite({ codesADay: 440 });
  const home = site.browser();
  await signIn(site, home, asha);
  const askFor = async (email: string, address: string, browser = site.browser(address)) =>
    browser.submit(await browser.open(signInPage), signInPage, { email });
  for (let one = 0; one < 350; one++)
    await askFor(`stranger${one}@far.example`, `198.51.${Math.floor(one / 50)}.1`);
  const before = (await site.emails()).length;

  const seen = async (email: string, address: string) => {
    const { status, html } = await askFor(email, address);
    return [status, html.replaceAll(email, "(address)").replaceAll(/nonce="[^"]+"/gu, "")];
  };
  const known = await seen(asha, "192.0.2.1");
  expect(await seen("newcomer@home.example", "192.0.2.2")).toEqual(known);
  expect(known.join()).toContain("only send one if this address has an account here already");
  expect(known.join()).toContain("ask again in 60 minutes");
  expect((await site.emails()).slice(before).map(({ to }) => to)).toEqual([asha]);
  await home.submit(await home.open("/pakshi/account"), "/pakshi/sign-out");
  expect((await askFor(asha, "", home)).html).not.toContain("only send one");

  // The 50 strangers who got no code have used up none of the day.
  vi.setSystemTime(new Date("2027-01-04T08:01:00Z"));
  await askFor("newcomer@home.example", "192.0.2.2");
  expect((await site.emails()).at(-1)?.to).toBe("newcomer@home.example");
});

it("lets a whole school in on its first morning, because a code that is typed no longer waits", async () => {
  const site = await openSite();
  for (let pupil = 0; pupil < 320; pupil++) {
    const browser = site.browser("203.0.113.1");
    await signIn(site, browser, `pupil${pupil}@school.example`);
    expect(visitorOf(browser).session).not.toBeNull();
  }
  // A stranger there types none, and gets fewer.
  const ask = async (one: number) => {
    const browser = site.browser("203.0.113.2");
    const email = `stranger${one}@far.example`;
    return browser.submit(await browser.open(signInPage), signInPage, { email });
  };
  for (let one = 0; one < 100; one++) expect((await ask(one)).status).toBe(200);
  expect((await ask(100)).status).toBe(429);
});

it("keeps codes for those who had an account before, also if a stranger types every one of theirs", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-03T07:00:00Z") });
  const site = await openSite({ codesADay: 40 });
  await signIn(site, site.browser(), asha);
  vi.setSystemTime(new Date("2027-01-04T08:00:00Z"));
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
  for (let one = 0; one < 30; one++)
    await signIn(site, site.browser(`198.51.${one}.1`), `eve${one}@far.example`);
  const before = await site.emails();
  expect(before.length).toBeLessThan(40);
  const page = await signIn(site, site.browser("192.0.2.9"), "newcomer@home.example");
  expect(page.html).not.toContain("Sign out");
  const owner = site.browser("192.0.2.1");
  await signIn(site, owner, asha);
  expect(visitorOf(owner).session).not.toBeNull();
  expect((await site.emails()).slice(before.length).map(({ to }) => to)).toEqual([asha]);
});

it("sends an account three of the last codes of a day, so nobody uses them up with some accounts", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-03T07:00:00Z") });
  const site = await openSite({ codesADay: 40 });
  const home = "203.0.113.7";
  await signIn(site, site.browser(home), asha);
  const eve = site.browser("198.51.100.1");
  await signIn(site, eve, "eve@far.example");
  await eve.submit(await eve.open("/pakshi/account"), "/pakshi/sign-out");
  vi.setSystemTime(new Date("2027-01-04T08:00:00Z"));
  for (let one = 0; one < 30; one++)
    await signIn(site, site.browser(`198.51.${one}.1`), `eve${one}@far.example`);
  const before = (await site.emails()).length;
  const since = async () => (await site.emails()).slice(before).map(({ to }) => to);

  const ask = async (browser: Browser, email: string) =>
    (await browser.submit(await browser.open(signInPage), signInPage, { email })).html;
  const pages: string[] = [];
  for (let time = 0; time < 5; time++)
    pages.push((await ask(eve, "eve@far.example")).replaceAll(/nonce="[^"]+"/gu, ""));
  expect(await since()).toEqual(Array.from({ length: 3 }, () => "eve@far.example"));
  expect(pages[4]).toBe(pages[0]);

  // Strangers get two of the owner's. The third is for a place where they have signed in.
  for (let place = 1; place <= 5; place++) await ask(site.browser(`192.0.2.${place}`), asha);
  expect((await since()).filter((to) => to === asha)).toHaveLength(2);
  const owner = site.browser(home);
  await signIn(site, owner, asha);
  expect(visitorOf(owner).session).not.toBeNull();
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
  const site = await openSite();
  const home = "203.0.113.7";
  await signIn(site, site.browser(home), asha);
  const ask = async (address: string) => {
    const browser = site.browser(address);
    return browser.submit(await browser.open(signInPage), signInPage, { email: asha });
  };
  for (let place = 1; place <= 6; place++)
    for (let time = 0; time < 5; time++) await ask(`198.51.100.${place}`);
  const before = (await site.emails()).length;
  expect((await ask("192.0.2.1")).html).toContain("only send another one if you have signed in");
  expect(await site.emails()).toHaveLength(before);

  const owner = site.browser(home);
  await signIn(site, owner, asha);
  expect(visitorOf(owner).session).not.toBeNull();
  // Nothing that a stranger sees has changed, so they don't learn that somebody has an account.
  expect((await ask("192.0.2.1")).html).toContain("only send another one if you have signed in");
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
  expect(visitorOf(owner).session).not.toBeNull();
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
  // Google's tokens would open more than who it is.
  expect(JSON.stringify(await site.rows("SELECT * FROM accounts_logins"))).not.toContain('"at"');

  // Another browser that opens the address with this answer isn't signed in.
  const [hers, thief] = [site.browser(), site.browser()];
  const sent = await site.goToGoogle(hers);
  const before = site.asked.length;
  await site.comeBack(thief, sent);
  expect(visitorOf(thief).session).toBeNull();
  expect(site.asked).toHaveLength(before);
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
  await site.findOrAdd({ email: "ines@gmail.com", name: "Ines", phone: null, language: null });
  for (const email of ["ines@gmail.com", "eve@gmail.com"]) {
    const browser = site.browser();
    const page = await site.comeWithGoogle(browser, email);
    expect(page).toMatchObject({ status: 403, html: expect.stringContaining(email) });
    expect(visitorOf(browser).session).toBeNull();
  }
  // So staff can still correct the address.
  expect(await site.rows("SELECT email_proven FROM accounts")).toEqual([{ email_proven: 0 }]);
  expect(await site.provenOwnerOf("ines@gmail.com")).toBeNull();
  await site.ask("accounts.add", { person: { email: "ines@gmail.com" }, invite: null });
  const browser = site.browser();
  await site.comeWithGoogle(browser, "ines@gmail.com");
  expect(visitorOf(browser).session).not.toBeNull();
  expect(await site.provenOwnerOf("Ines@gmail.com")).not.toBeNull();
});

it("believes Google about a company's address only if Google names the company, each time", async () => {
  const site = await openWithGoogle({ domains: ["acme.example"] });
  const email = "ann@acme.example";
  const isIn = async (who: string, hd?: string, sub?: string) => {
    const browser = site.browser();
    const page = await site.comeWithGoogle(browser, who, hd, sub);
    return { page, browser, isIn: visitorOf(browser).session !== null };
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
