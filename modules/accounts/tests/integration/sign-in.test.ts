import { afterEach, expect, it, vi } from "vitest";

import type { Page } from "../browser.ts";
import { accountIn, openSite, signIn, visitorOf } from "../site.ts";

afterEach(() => vi.useRealTimers());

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
  expect((await other.submit(page, "/pakshi/sign-in/link")).url.href).toBe(desk);
});

it("stops accepting codes after five wrong ones, also when they come together", async () => {
  const site = await openSite();
  const browser = site.browser();
  const page = await browser.submit(await browser.open(signInPage), signInPage, { email: asha });
  const code = await site.codeFor(asha);
  const wrong = code.startsWith("0") ? "1111 1111" : "0000 0000";
  const tries = await Promise.all(
    Array.from({ length: 20 }, () => browser.submit(page, codePage, { code: wrong })),
  );
  expect(tries.filter(({ html }) => html.includes("This isn&#39;t the code"))).toHaveLength(4);
  const late = await browser.submit(page, codePage, { code });
  expect(late.html).toContain("There were too many wrong codes.");
  expect(visitorOf(browser).session).toBeNull();
});

it("accepts a code only in the browser that asked for it, once, and for ten minutes", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T09:00:00Z") });
  const site = await openSite();
  const [hers, thief] = [site.browser(), site.browser("198.51.100.9")];
  const start = async (browser: typeof hers) =>
    browser.submit(await browser.open(signInPage), signInPage, { email: asha });
  const page = await start(hers);
  const code = await site.codeFor(asha);
  await start(thief);
  await thief.submit(page, codePage, { code });
  expect(visitorOf(thief).session).toBeNull();

  vi.setSystemTime(new Date("2027-01-01T09:10:00Z"));
  await hers.submit(page, codePage, { code });
  expect(visitorOf(hers).session).toBeNull();
  vi.setSystemTime(new Date("2027-01-01T09:09:59Z"));
  const copy = new Map(hers.cookies);
  await hers.submit(page, codePage, { code });
  expect(visitorOf(hers).session).not.toBeNull();
  thief.cookies.clear();
  for (const [name, value] of copy) thief.cookies.set(name, value);
  await thief.submit(page, codePage, { code });
  expect(visitorOf(thief).session).toBeNull();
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
  const linkPage = "/pakshi/sign-in/link";
  // A preview in a chat opens it too, and must not use it up.
  await site.browser().open(link);
  const browser = site.browser();
  const page = await browser.open(link);
  expect(page.html).toContain(asha);
  const details = await browser.submit(page, linkPage);
  const done = await browser.submit(details, "/pakshi/sign-in/details", {
    "field.school": "Hill Road",
  });
  expect(done.url.href).toBe("https://school.example/");
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: { email: asha, school: "Hill Road" },
  });

  const late = site.browser();
  expect((await late.submit(page, linkPage)).status).toBe(410);
  expect(visitorOf(late).session).toBeNull();

  await site.deploy({ join: "invited" });
  expect(await site.linkFor("ravi@home.example")).toContain("has no account at Tom");
});

it("tells a stranger on an invited-only site nothing, except by email", async () => {
  const site = await openSite({ accounts: { join: "invited" } });
  accountIn(await site.ask("accounts.add", { person: { email: asha }, invite: null }));
  const wayOf = async (email: string) => {
    const browser = site.browser();
    const code = await browser.submit(await browser.open(signInPage), signInPage, { email });
    const wrong = await browser.submit(code, codePage, { code: "12345678" });
    const seen = ({ url, status, html }: Page) => [
      url.pathname,
      status,
      html.replaceAll(email, "(address)").replaceAll(/nonce="[^"]+"/gu, ""),
    ];
    return [seen(code), seen(wrong)];
  };
  expect(await wayOf("eve@home.example")).toEqual(await wayOf(asha));

  const [toEve, toAsha] = await site.emails();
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

it("signs in with Google, and asks for a code if Google can't be sure of the address", async () => {
  const asked: URLSearchParams[] = [];
  let claims = {};
  const site = await openSite({
    accounts: { signInWith: ["email", "google"] },
    google: async (_, init) => {
      asked.push(new URLSearchParams(await new Response(init?.body).text()));
      const token = new TextEncoder().encode(JSON.stringify(claims));
      const id_token = `e30.${token.toBase64({ alphabet: "base64url", omitPadding: true })}.x`;
      return Response.json({ id_token, access_token: "unused", expires_in: 3599 });
    },
  });
  const goToGoogle = async (browser: ReturnType<typeof site.browser>) => {
    const { url } = await browser.submit(
      await browser.open(`${signInPage}?returnTo=/courses`),
      "/pakshi/sign-in/google",
    );
    expect(url.origin).toBe("https://accounts.google.com");
    return url.searchParams;
  };
  const comeBack = (browser: ReturnType<typeof site.browser>, state: string | null) =>
    browser.open(
      `/pakshi/sign-in/google?${new URLSearchParams({ state: state ?? "", code: "g" }).toString()}`,
    );
  const claim = (email: string, nonce: string | null) => ({
    iss: "https://accounts.google.com",
    aud: "client",
    exp: Date.now() / 1000 + 3600,
    nonce,
    email,
    email_verified: true,
  });

  const browser = site.browser();
  const sent = await goToGoogle(browser);
  claims = claim("Asha@gmail.com", sent.get("nonce"));
  // Another browser that opens the address with this answer isn't signed in.
  const other = site.browser();
  await goToGoogle(other);
  await comeBack(other, sent.get("state"));
  expect(visitorOf(other).session).toBeNull();
  expect(asked).toEqual([]);

  expect((await comeBack(browser, sent.get("state"))).url.pathname).toBe("/courses");
  expect(await site.ask("accounts.current", {}, { visitor: visitorOf(browser) })).toMatchObject({
    ok: { email: "asha@gmail.com" },
  });
  const challenge = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(asked[0]?.get("code_verifier") ?? ""),
    ),
  );
  expect(sent.get("code_challenge")).toBe(
    challenge.toBase64({ alphabet: "base64url", omitPadding: true }),
  );

  const third = site.browser();
  const again = await goToGoogle(third);
  claims = claim("mira@old-company.example", again.get("nonce"));
  expect((await comeBack(third, again.get("state"))).url.pathname).toBe(codePage);
  expect(visitorOf(third).session).toBeNull();
  expect(await site.codeFor("mira@old-company.example")).not.toBe("");
});
