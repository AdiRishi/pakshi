import type { Json } from "@repo/definition/wire";
import { afterEach, expect, it, vi } from "vitest";

import type { Browser, Page } from "../browser.ts";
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
  vi.setSystemTime(new Date("2027-01-03T09:00:00Z"));
  await site.tick();
  expect(await count()).toEqual([{ people: 0 }]);
  expect(await site.events()).toEqual([]);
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

it("says so when a code can't go out just now, and sends one a moment later", async () => {
  let isFull = true;
  const site = await openSite({
    beforeSending: () => {
      if (isFull) throw new Error("The queue is full.");
    },
  });
  const browser = site.browser();
  const email = "asha@home.example";
  const page = await browser.submit(await browser.open("/pakshi/sign-in"), "/pakshi/sign-in", {
    email,
  });
  expect(page.status).toBe(503);
  expect(page.html).toContain("Try again in a minute.");
  isFull = false;
  await browser.submit(page, "/pakshi/sign-in", { email });
  expect(await site.codeFor(email)).toMatch(/\d{4} \d{4}/u);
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
  expect(await site.linkFor("ravi@home.example")).toContain("has no account at Tom");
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

/** A site whose visitors can come with Google. `google` is what Google says about the next one. */
async function openWithGoogle(join: "anyone" | "invited" = "anyone") {
  let google = { email: "" };
  const asked: URLSearchParams[] = [];
  const part = (value: Json) =>
    new TextEncoder()
      .encode(JSON.stringify(value))
      .toBase64({ alphabet: "base64url", omitPadding: true });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    expect(request.url).toBe("https://oauth2.googleapis.com/token");
    asked.push(new URLSearchParams(await request.text()));
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: "https://accounts.google.com",
      aud: "client",
      iat: now,
      exp: now + 3600,
      sub: `google-${google.email}`,
      name: "Asha Rao",
      email_verified: true,
      ...google,
    };
    const id_token = `${part({ alg: "RS256", kid: "1" })}.${part(claims)}.x`;
    return Response.json({ id_token, access_token: "at", token_type: "Bearer", expires_in: 3599 });
  });
  const site = await openSite({ accounts: { join, signInWith: ["email", "google"] } });
  const goToGoogle = async (browser: Browser) => {
    const { url } = await browser.submit(
      await browser.open(`${signInPage}?returnTo=/courses`),
      "/pakshi/sign-in/google",
    );
    expect(url.origin).toBe("https://accounts.google.com");
    return url.searchParams;
  };
  const comeBack = async (browser: Browser, sent: URLSearchParams) => {
    expect(sent.get("redirect_uri")).toBe("https://school.example/pakshi/auth/callback/google");
    const answer = new URLSearchParams({ state: sent.get("state") ?? "", code: "g" });
    return browser.open(`/pakshi/auth/callback/google?${answer.toString()}`);
  };
  return {
    ...site,
    asked,
    goToGoogle,
    comeBack,
    /** Goes there and back as somebody with this address. */
    comeWithGoogle: async (browser: Browser, email: string, hd?: string) => {
      google = { email, ...(hd !== undefined && { hd }) };
      return comeBack(browser, await goToGoogle(browser));
    },
  };
}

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
  await site.ask("accounts.add", { person: { email: "ines@gmail.com" }, invite: null });
  const browser = site.browser();
  await site.comeWithGoogle(browser, "ines@gmail.com");
  expect(visitorOf(browser).session).not.toBeNull();
});
