import type { Json } from "@repo/definition/wire";
import { action, content, defineSite, field, form, go, query, records } from "pakshi";
import { serve, type SiteBindings } from "pakshi/worker";
import { assert, expect, it, vi } from "vitest";

import { inHandlers, openSite, type WorkflowEvent } from "./support/site-worker.ts";

const makeSite = () =>
  defineSite({
    name: "Saanjh",
    timeZone: "Europe/London",
    languages: ["en-GB"],
    email: { from: "hello@saanjh.example" },
    accounts: { join: "anyone" },
    secrets: ["SMS_KEY"],
    data: {
      notes: records({ owned: true, whenAccountDeleted: "delete", fields: { text: field.text() } }),
      enquiries: form({ fields: { name: field.text() } }),
    },
  });

it("holds a reminder when the upgraded workflow would send it to the tutor instead of the student", async () => {
  const pending: WorkflowEvent[] = [];
  const reminders: string[] = [];
  const workflows: NonNullable<SiteBindings["WORKFLOWS"]> = {
    async createBatch({ instances }) {
      for (const { id, params } of instances) pending.push({ instanceId: id, payload: params });
      return { errors: [] };
    },
    async get() {
      return { status: async () => ({ status: "running" }), restart: async () => {} };
    },
  };
  function school(student: string, label: string) {
    const site = makeSite();
    const reminder = inHandlers(() =>
      site.workflow("reminder", {
        input: { audience: field.select({ label, options: [student, "tutor"] }) },
        run: ({ input, step }) =>
          step.do("Send reminder", async () => {
            reminders.push(input.audience === student ? "Asha" : "Mira");
          }),
      }),
    );
    return { ...openSite(site, { workflows }), reminder };
  }

  const original = school("student", "Who");
  await original.visit(() => original.reminder.start({ audience: "student" }, { id: "wheel" }));
  const [event] = pending;
  assert.isDefined(event);
  const upgraded = school("learner", "Who");
  await expect(upgraded.runWorkflow(event)).rejects.toMatchObject({ code: "condition" });
  expect(reminders).toEqual([]);
  await school("student", "Audience").runWorkflow(event);
  expect(reminders).toEqual(["Asha"]);
});

it("keeps each visitor's account and page number during overlapping queries", async () => {
  const site = makeSite();
  const { visit } = openSite(site, {
    answer: ({ visitor }) => ({ id: visitor?.session ?? null, email: "", name: null }),
  });
  const notes = (signedIn: boolean) =>
    query({
      signedIn,
      input: { page: field.number({ default: 1 }) },
      run: ({ account, input }) => ({ owner: account?.id, page: input.page }),
    });
  const mine = notes(true);
  const shared = notes(false);
  const { result } = await visit(async () => {
    const first = await mine();
    const ravi = await visit(
      async () => [await mine(), await shared()],
      "__Host-pakshi-session=ravi",
    );
    return { first, ravi: ravi.result, next: await mine({ page: 2 }) };
  }, "__Host-pakshi-session=asha");

  expect(result).toStrictEqual({
    first: { owner: "asha", page: 1 },
    ravi: [
      { owner: "ravi", page: 1 },
      { owner: undefined, page: 1 },
    ],
    next: { owner: "asha", page: 2 },
  });
});

it("sends a visitor who isn't signed in to the sign-in page, and back to where they were", async () => {
  const site = makeSite();
  const refused = { _tag: "Refusal", code: "signed_out", message: "Nobody is signed in." } as const;
  const { visit } = openSite(site, { answer: () => ({ refused }) });
  const redirect = await visit(() => site.data.notes.list({ limit: 1 })).catch(
    (thrown: Response) => thrown,
  );

  expect(redirect).toBeInstanceOf(Response);
  expect(redirect instanceof Response && redirect.headers.get("Location")).toBe(
    "https://saanjh.example/pakshi/sign-in?returnTo=%2Fcourses%3Fpage%3D2",
  );
});

it("sends a visitor to the page that says why while the site's records are being restored", async () => {
  const site = makeSite();
  const refused = { _tag: "Refusal", code: "closed", message: "The site is closed." } as const;
  const { visit } = openSite(site, { answer: () => ({ refused }) });
  const redirect = await visit(() => site.data.notes.count()).catch((thrown: Response) => thrown);
  expect(redirect instanceof Response && redirect.headers.get("Location")).toBe(
    "https://saanjh.example/pakshi/closed",
  );
});

it("leads the browser out of the site's own pages, to one of Pakshi's", async () => {
  const answers = new Map([
    ["/pay", { href: "/pakshi/pay/1", statusCode: 307, isSerializedRedirect: true }],
    ["/thanks", { href: "/thanks", statusCode: 307, isSerializedRedirect: true }],
  ]);
  const { open } = openSite(makeSite(), {
    pages: async ({ url }) => Response.json(answers.get(new URL(url).pathname)),
  });
  const call = async (path: string) =>
    (await open(path, { method: "POST", headers: { "x-tsr-serverfn": "true" } })).json();
  expect(await call("/pay")).toMatchObject({ href: "/pakshi/pay/1", reloadDocument: true });
  expect(await call("/thanks")).toEqual(answers.get("/thanks"));
});

it("gives a new browser a cookie only once the Runtime keeps something for it", async () => {
  const site = makeSite();
  const read = () => site.data.notes.count();
  const reading = openSite(site, { answer: () => 0 });
  const { response: afterReading } = await reading.visit(read);
  expect(afterReading.headers.get("Set-Cookie")).toBeNull();

  const writing = openSite(site, { answer: () => 0, remembersGuest: true });
  const { response } = await writing.visit(async () => [await read(), await read()]);
  const [first, second] = writing.calls.map(({ visitor }) => visitor?.guest);
  expect(first).toBe(second);
  expect(response.headers.get("Set-Cookie")).toBe(
    `__Host-pakshi-guest=${first}; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax; Secure`,
  );
});

it("tells a handler that uses site what to use in its place", async () => {
  const site = makeSite();
  inHandlers(() => {
    site.on("form.submitted", {
      name: "Tell the desk",
      async run() {
        await site.data.notes.count();
      },
    });
  });
  const { handle, calls } = openSite(site);
  const input = { eventId: "e1", collection: "enquiries", record: { id: "r1", name: "Asha" } };
  expect(await handle("event:form.submitted:Tell the desk", input, "e1")).toMatchObject({
    failed: expect.stringContaining("Use site.system.data.notes."),
  });
  expect(calls).toEqual([]);
});

it("runs a handler for the Runtime alone, without a visitor and with the name of its run", async () => {
  const site = makeSite();
  inHandlers(() => {
    site.on("form.submitted", {
      name: "Tell the desk",
      async run({ record, eventId }) {
        await site.system.email.send({
          to: { staff: "enquiries.read" },
          subject: `${record.name}, ${record.createdAt.getFullYear()}`,
          text: `${eventId} ${site.secrets.SMS_KEY} ${site.url("/desk")}`,
        });
      },
    });
  });
  const { open, handle, calls, readDefinition } = openSite(site);
  const input = {
    eventId: "e1",
    collection: "enquiries",
    record: { id: "r1", name: "Asha", createdAt: { $date: "2027-02-14T09:00:00.000Z" } },
  };

  const body = JSON.stringify({ handler: "event:form.submitted:Tell the desk", input, run: "e1" });
  // As a visitor, whatever they send. Only the binding of the Runtime says who asks.
  const headers = { Authorization: "Bearer pakshi", from: "pakshi" };
  expect((await open("/pakshi/handle", { method: "POST", headers, body })).status).toBe(404);
  expect((await open("/pakshi/definition", { headers })).status).toBe(404);
  expect(calls).toEqual([]);

  expect(await handle("event:form.submitted:Tell the desk", input, "e1")).toEqual({ ok: null });
  expect(calls).toMatchObject([
    {
      call: "email.send",
      visitor: null,
      run: "e1",
      input: {
        to: { staff: "enquiries.read" },
        subject: "Asha, 2027",
        parts: [{ text: "e1 sms-1 https://saanjh.example/desk" }],
      },
    },
  ]);
  expect((await readDefinition()).handlers.events).toEqual([
    { event: "form.submitted", name: "Tell the desk" },
  ]);
});

it("tells staff why an action was refused, and hides nothing from the log when it broke", async () => {
  const site = makeSite();
  inHandlers(() => {
    site.action("notes", "move", {
      label: "Move",
      needs: "any staff",
      run: () => void site.at("2027-03-28", "01:30"),
    });
    site.action("notes", "break", {
      label: "Break",
      needs: "any staff",
      run: () => {
        throw new Error("No such room.");
      },
    });
  });
  const { handle } = openSite(site);
  const staff = { id: "1", name: "Mira", email: "mira@x.example", permissions: [] };
  const log = vi.spyOn(console, "error").mockReturnValue();

  expect(await handle("action:notes.move", { staff })).toEqual({
    ok: {
      refused: {
        _tag: "Refusal",
        code: "invalid",
        message: "The clocks skip 01:30 on 2027-03-28. Choose another time.",
        fix: 'Pass a day and a time, as in site.at("2027-06-01", "09:00").',
      },
    },
  });
  expect(await handle("action:notes.break", { staff })).toEqual({ failed: "No such room." });
  expect(log).toHaveBeenCalledOnce();
});

it("passes Pakshi's own pages and files on to the Runtime", async () => {
  const { open, forwarded } = openSite(makeSite());
  expect(await (await open("/pakshi/files/f1/a.jpg")).text()).toBe("from the Runtime");
  expect(forwarded).toEqual(["/pakshi/files/f1/a.jpg"]);
});

it("sends a visitor from an old address to the new one, and only from the page itself", async () => {
  const site = defineSite({
    name: "News",
    timeZone: "Asia/Kolkata",
    languages: ["en", "hi"],
    data: {
      news: content({
        path: "/$language/news/$slug",
        fields: { title: field.text(), slug: field.slug({ from: "title" }) },
      }),
    },
  });
  const { visit } = openSite(site, {
    answer: () => ({ id: "n1", language: "hi", slug: "नया", url: { $path: "/hi/news/नया" } }),
  });
  const read = () => site.data.news.get({ slug: "पुराना" });
  const old = `/hi/news/${encodeURIComponent("पुराना")}?from=mail`;
  const thrown = await visit(read, "", old).catch((error: Response) => error);
  expect(thrown instanceof Response && thrown.headers.get("Location")).toBe(
    `https://saanjh.example/hi/news/${encodeURIComponent("नया")}?from=mail`,
  );
  const { result } = await visit(read, "", "/hi/other");
  expect(result).toMatchObject({ id: "n1" });

  // A page that selects only the title still leaves its old address, and gets no more than that.
  const title = () => site.data.news.get({ slug: "पुराना" }, { select: { title: true } });
  await expect(visit(title, "", old)).rejects.toBeInstanceOf(Response);
  expect((await visit(title, "", "/hi/other")).result).toEqual({ id: "n1" });
});

it("takes the language of a page from its address, or else from the visitor", async () => {
  const site = defineSite({
    name: "News",
    timeZone: "Asia/Kolkata",
    languages: ["en", "hi", "no"],
    data: {},
  });
  const { open } = openSite(site, { pages: async () => new Response(site.language) });
  const languageOf = async (path: string, reads: string) =>
    (await open(path, { headers: { "Accept-Language": reads } })).text();
  expect(await languageOf("/hi/news/no", "en")).toBe("hi");
  expect(await languageOf("/plan?language=hi", "en")).toBe("hi");
  // A word further back is no language, and neither is one that the site doesn't have.
  expect(await languageOf("/news/no", "hi-IN,hi;q=0.9,en;q=0.5")).toBe("hi");
  expect(await languageOf("/fr/news", "fr")).toBe("en");
});

it("keeps the address of an order from search engines and other sites", async () => {
  const site = defineSite({
    name: "Saanjh",
    timeZone: "Europe/London",
    languages: ["en-GB"],
    email: { from: "hello@saanjh.example" },
    payments: { currencies: { GBP: "stripe" } },
    shop: { deliverTo: ["GB"] },
    pages: { order: "/order" },
    data: {},
  });
  const { open } = openSite(site, {
    answer: ({ call }) => (call === "shop.orders.get" ? null : []),
    pages: async ({ url }) => {
      if (url.includes("order")) await site.shop.orders.get({ link: "abc" });
      return new Response("A page");
    },
  });
  // The site can lead from the path in `pages` to one with a language.
  const { headers } = await open("/fr/order?order=abc");
  expect(headers.get("X-Robots-Tag")).toBe("noindex");
  expect(headers.get("Referrer-Policy")).toBe("same-origin");
  expect((await open("/about")).headers.get("Referrer-Policy")).toBeNull();
});

it("leaves the sitemap to Pakshi unless the site has its own", async () => {
  const site = makeSite();
  const page = async () =>
    new Response("<h1>A page</h1>", { headers: { "Content-Type": "text/html" } });
  const without = openSite(site, { pages: page });
  expect(await (await without.open("/sitemap.xml")).text()).toBe("from the Runtime");
  const own = openSite(site, { pages: async () => new Response("User-agent: *") });
  expect(await (await own.open("/robots.txt")).text()).toBe("User-agent: *");
});

it("sends an address with a slash at the end on once, and for good", async () => {
  const led: string[] = ["/2016/storm", "/visit", "/robots.txt"];
  const { open } = openSite(makeSite(), {
    answer: ({ input }) =>
      led.some((path) => JSON.stringify(input).includes(path)) ? "/news/storm" : null,
    // As TanStack Router does, on a site that has "/news" and "/visit".
    pages: async ({ url }) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith("/"))
        return new Response(null, { status: 307, headers: { Location: pathname.slice(0, -1) } });
      return new Response("", { status: ["/news", "/visit"].includes(pathname) ? 200 : 404 });
    },
  });
  const follow = async (path: string) => {
    const { status, headers } = await open(path);
    return [status, headers.get("Location")];
  };
  expect(await follow("/2016/storm/")).toEqual([301, "https://saanjh.example/news/storm"]);
  expect(await follow("/news/")).toEqual([301, "https://saanjh.example/news"]);
  // A page wins against an old address, and so do the files that Pakshi serves.
  expect(await follow("/visit/")).toEqual([301, "https://saanjh.example/visit"]);
  expect((await open("/robots.txt")).status).toBe(200);
});

it("asks the Runtime once for a page with one query, and not at all before somebody signs in", async () => {
  const site = makeSite();
  const latest = query({
    input: { text: field.text({ maxLength: 20 }), page: field.number({ default: 1 }) },
    run: ({ input }) => site.system.data.notes.count({ where: { text: input.text } }),
  });
  const mine = query({ signedIn: true, run: () => site.data.notes.all() });
  const { visit, calls } = openSite(site, { answer: () => 3 });
  expect((await visit(() => latest({ text: "Rain" }))).result).toBe(3);
  expect(calls.map(({ call }) => call)).toEqual(["data.count"]);

  const signIn = await visit(() => mine()).catch((thrown: Response) => thrown);
  expect(signIn instanceof Response && signIn.headers.get("Location")).toContain("/pakshi/sign-in");
  expect(calls).toHaveLength(1);
});

it("gives a photo receipt, a destination or a refusal to the same action caller", async () => {
  const { visit } = openSite(makeSite());
  const upload = action({
    input: { photo: field.image({ optional: true }) },
    refusals: { needs_jpeg: "Please choose a JPEG." },
    run: ({ input, refuse }) => {
      if (!input.photo) return go("/thanks");
      if (input.photo.type !== "image/jpeg") return refuse("needs_jpeg");
      return { bytes: input.photo.size };
    },
  });
  const submit = async (photo: File | null) => {
    const { result } = await visit(() => upload({ photo }));
    if (!result.ok) return result.code;
    if (result.go !== null) return result.go;
    return result.value.bytes;
  };

  expect(await submit(new File(["abc"], "bowl.jpg", { type: "image/jpeg" }))).toBe(3);
  expect(await submit(null)).toBe("/thanks");
  expect(await submit(new File(["abc"], "bowl.png", { type: "image/png" }))).toBe("needs_jpeg");
});

it("lets nothing private wait in the browser while somebody signs in", async () => {
  const site = makeSite();
  const code = field.text({ private: true, optional: true });
  const open = action({
    signedIn: true,
    input: { name: field.text(), door: field.group({ optional: true, fields: { code } }) },
    run: () => null,
  });
  const { visit } = openSite(site, {
    answer({ call, input }) {
      if (call === "accounts.current") return null;
      if (call !== "data.read_input") return { message: "Please sign in first.", fields: {} };
      // SAFETY: It is what the site asks with this call.
      const { values } = input as { readonly values: { readonly [name: string]: Json } };
      return { door: null, ...values };
    },
  });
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

it("reads a form as the visitor meant it", async () => {
  const order = action({
    input: {
      name: field.text(),
      note: field.text({ maxLength: 5 }),
      home: field.address(),
      kiln: field.text(),
    },
    run: ({ input }) => input,
  });
  const { visit } = openSite(makeSite(), {
    answer({ input }) {
      // SAFETY: It is what the site asks with `data.read_input`.
      const { values } = input as { readonly values: { readonly [name: string]: Json } };
      return values;
    },
  });
  const form = new FormData();
  const written = {
    name: "Bea",
    // A browser counts the line break once, and sends two characters.
    note: "ab\r\ncd",
    "home.line1": "1 High Street",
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
        home: { country: "GB" },
      },
    },
  });
});

it("signs a visitor in on a page of the site, whose browser keeps what the Runtime sets", async () => {
  const site = makeSite();
  const session = "__Host-pakshi-session=token; Path=/; HttpOnly; Secure; SameSite=Lax";
  const { calls, visit } = openSite(site, {
    answer: ({ call }) =>
      call === "accounts.check_code"
        ? { to: "https://saanjh.example/notes?new", cookies: [session] }
        : null,
  });
  const check = action({
    input: { code: field.text(), returnTo: field.text() },
    run: ({ input }) => site.accounts.signIn.check(input),
  });
  const signedIn = await visit(
    () => check({ code: "1234 5678", returnTo: "/notes?new" }),
    "__Host-pakshi-signing-in=asha",
  );
  expect(signedIn.result).toEqual({ ok: true, value: undefined, go: "/notes?new" });
  expect(signedIn.response.headers.getSetCookie()).toEqual([session]);
  expect(signedIn.response.headers.get("Cache-Control")).toBe("no-store");
  expect(calls.at(-1)?.input).toMatchObject({
    signingIn: "asha",
    code: "1234 5678",
    returnTo: "/notes?new",
    browser: { origin: "https://saanjh.example" },
  });

  const signOut = action(() => site.accounts.signOut());
  const signedOut = await visit(() => signOut(), "__Host-pakshi-session=token");
  expect(signedOut.response.headers.getSetCookie()).toContainEqual(
    expect.stringMatching(/^__Host-pakshi-session=; Max-Age=0; Path=\/; HttpOnly;/u),
  );
});

it("signs nobody in or out on a page that a link leads to", async () => {
  const site = makeSite();
  const { calls, visit } = openSite(site);
  const check = async () => {
    await site.accounts.signIn.check({ code: "1234 5678" });
  };
  const inAction = action(check);
  const ways = {
    query: query(check),
    "an action in a query": query(async () => {
      await inAction();
    }),
    "sending in a query": query(() => site.accounts.signIn.send("eve@bad.example")),
    "signing out in a query": query(() => site.accounts.signOut()),
    "a page or a route": check,
  };
  for (const way of Object.values(ways))
    await expect(visit(() => way())).rejects.toThrow("Call it in an action().");
  expect(calls).toEqual([]);
});

it("keeps in the address of the sign-in page where somebody came from", async () => {
  const site = defineSite({
    name: "Saanjh",
    timeZone: "Europe/London",
    languages: ["en-GB"],
    email: { from: "hello@saanjh.example" },
    accounts: { join: "anyone" },
    pages: { signIn: "/welcome" },
    data: {},
  });
  const open = query(() => site.accounts.signIn.open());
  const from = async (headers: Readonly<Record<string, string>>) => {
    const { visit } = openSite(site, { answer: () => ({ cookies: [], returnTo: "/" }) });
    const { result } = await visit(
      async () => open().catch((thrown: Response) => thrown),
      "",
      "/welcome",
      headers,
    );
    return result instanceof Response ? result.headers.get("Location") : null;
  };
  const here = "https://saanjh.example/welcome";
  expect(await from({ Referer: "https://saanjh.example/courses?page=2" })).toBe(
    "/welcome?returnTo=%2Fcourses%3Fpage%3D2",
  );
  // After a click on a link of the router, the browser names the new page as the one that asks.
  expect(await from({ Referer: here, "Pakshi-Came-From": "https://saanjh.example/courses" })).toBe(
    "/welcome?returnTo=%2Fcourses",
  );
  for (const other of ["https://evil.example/courses", here, `${here}?returnTo=/`])
    expect(await from({ Referer: other })).toBeNull();
});

it.each([
  { isSignedIn: true, details: null, destination: "/notes" },
  {
    isSignedIn: false,
    details: "/pakshi/sign-in/details?returnTo=%2Fnotes",
    destination: "/pakshi/sign-in/details?returnTo=%2Fnotes",
  },
])("resumes sign-in at $destination", async ({ isSignedIn, details, destination }) => {
  const site = makeSite();
  const { visit } = openSite(site, {
    answer: () => ({
      isSignedIn,
      details,
      returnTo: "/notes",
      sentTo: null,
      problem: null,
      waits: null,
      ways: ["email"],
      join: "anyone",
      cookies: [],
    }),
  });
  const redirect = await visit(() => site.accounts.signIn.open()).catch(
    (thrown: Response) => thrown,
  );
  expect(redirect instanceof Response && redirect.headers.get("Location")).toBe(
    `https://saanjh.example${destination}`,
  );
});

it("sends only the profile fields when syncing a Better Auth user", async () => {
  const site = defineSite({
    name: "Harbour",
    timeZone: "Europe/London",
    languages: ["en"],
    data: {},
    accounts: {},
    pages: { signIn: "/enter" },
  });
  const { visit, calls } = openSite(site);
  const profile = {
    id: "user_asha",
    email: "asha@school.example",
    emailVerified: true,
    name: "Asha",
  };
  const user = { ...profile, image: null, createdAt: new Date(), updatedAt: new Date() };
  await visit(() => site.system.accounts.sync(user));
  expect(calls.find(({ call }) => call === "accounts.sync")?.input).toEqual(profile);
});

it.each([
  [undefined, "frame-ancestors 'self'"],
  ["default-src 'self'", "default-src 'self', frame-ancestors 'self'"],
  ["Frame-Ancestors https://school.example", "Frame-Ancestors https://school.example"],
])("protects a site's own pages and respects its framing rules (%s)", async (policy, expected) => {
  const { open } = openSite(makeSite(), {
    pages: async () => {
      const headers = new Headers({ "Content-Type": "text/html" });
      if (policy) headers.set("Content-Security-Policy", policy);
      return new Response("A page", { headers });
    },
  });
  const { headers } = await open("/courses");
  expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(headers.get("Content-Security-Policy")).toBe(expected);
});

it("lets the configured Studio frame both a live page and a draft", async () => {
  const { open } = openSite(makeSite(), {
    answer: () => ({ isWhole: true, endsAt: 2000000000000 }),
    pages: async () =>
      new Response("<body>Lesson</body>", { headers: { "Content-Type": "text/html" } }),
  });
  for (const Cookie of ["", "__Host-pakshi-preview=draft"]) {
    const response = await open("/lesson", {
      headers: { Cookie, "Sec-Fetch-Dest": "iframe", Referer: "https://unrelated.example/" },
    });
    expect(response.headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors 'self' https://desk.school.example",
    );
    expect((await response.text()).includes('pakshi: "pressed"')).toBe(Boolean(Cookie));
  }
});
