import { action, content, defineSite, field, form, go, query, records } from "pakshi";
import { type SiteBindings } from "pakshi/worker";
import { assert, expect, it } from "vitest";

import { inHandlers, openSite, type WorkflowEvent } from "../support/site-worker.ts";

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

function workflowQueue() {
  const pending: WorkflowEvent[] = [];
  const workflows: NonNullable<SiteBindings["WORKFLOWS"]> = {
    async createBatch({ instances }) {
      for (const { id, params } of instances) pending.push({ instanceId: id, payload: params });
      return { errors: [] };
    },
    async get() {
      return { status: async () => ({ status: "running" }), restart: async () => {} };
    },
  };
  return { workflows, pending };
}

it.each([
  { venue: "Pier", sessions: ["Morning"], field: "venue" },
  { venue: "Hall", sessions: ["Lunch"], field: "sessions" },
  { venue: "Hall", sessions: [], field: "sessions" },
  { venue: "Hall", sessions: ["Morning", "Evening"], field: "sessions" },
])(
  "refuses a reminder for $venue and $sessions before scheduling it",
  async ({ venue, sessions, field: wrong }) => {
    const site = makeSite();
    const { workflows, pending } = workflowQueue();
    const venues: readonly string[] = ["Hall", "Garden"];
    const times: readonly string[] = ["Morning", "Evening"];
    const reminder = inHandlers(() =>
      site.workflow("reminder", {
        input: {
          lessons: field.list({
            fields: {
              venue: field.select({ options: venues }),
              sessions: field.select({ options: times, many: true, max: 1 }),
            },
          }),
        },
        async run() {},
      }),
    );
    const { visit } = openSite(site, { workflows });
    await expect(
      visit(() => reminder.start({ lessons: [{ venue, sessions }] }, { id: "cello" })),
    ).rejects.toMatchObject({
      code: "invalid",
      message: expect.stringContaining(`lessons.${wrong}`),
    });
    expect(pending).toEqual([]);
  },
);

it("starts a workflow only with amounts in the currencies of its fields", async () => {
  const site = makeSite();
  const { workflows, pending } = workflowQueue();
  const currencies = ["GBP", "EUR"] as const;
  const invoice = inHandlers(() =>
    site.workflow("invoice", {
      input: {
        fee: field.money({ currency: "GBP", optional: true }),
        price: field.price({ currencies, optional: true }),
      },
      async run() {},
    }),
  );
  const { visit } = openSite(site, { workflows });
  const start = (input: { readonly fee?: unknown; readonly price?: unknown }) =>
    // SAFETY: Code without types can pass anything, and nothing checks the input after this.
    visit(() => invoice.start(input as never, { id: "cello" }));
  const pounds = { minorUnits: 1200, currency: "GBP" };
  const euros = { minorUnits: 1400, currency: "EUR" };
  await start({ fee: pounds, price: { GBP: pounds, EUR: euros } });
  expect(pending).toHaveLength(1);
  for (const fee of [{ ...pounds, minorUnits: -1 }, { ...pounds, minorUnits: 0.25 }, euros, "£12"])
    await expect(start({ fee })).rejects.toMatchObject({
      code: "invalid",
      fields: { fee: "This isn't an amount in GBP." },
    });
  for (const wrong of [
    { price: { GBP: euros } },
    { price: { USD: { ...pounds, currency: "USD" } } },
  ])
    await expect(start(wrong)).rejects.toMatchObject({ code: "invalid" });
  expect(pending).toHaveLength(1);
});

it("delivers the supplied address and one copy of each selected parcel insert", async () => {
  const site = makeSite();
  const { workflows, pending } = workflowQueue();
  const parcels: unknown[] = [];
  const shipment = inHandlers(() =>
    site.workflow("shipment", {
      input: {
        destination: field.group({
          fields: {
            address: field.address(),
            copies: field.list({ optional: true, fields: { name: field.text() } }),
          },
        }),
        inserts: field.select({ options: ["Programme", "Map"], many: true, max: 1 }),
      },
      async run({ input }) {
        parcels.push(input);
      },
    }),
  );
  const { visit, runWorkflow } = openSite(site, { workflows });
  const address = { line1: "10 The Street", city: "York", country: "GB", postcode: "YO1 6GA" };
  await visit(() =>
    shipment.start({ destination: { address }, inserts: ["Map", "Map"] }, { id: "parcel" }),
  );
  const [event] = pending;
  assert.isDefined(event);
  await runWorkflow(event);
  expect(parcels).toEqual([{ destination: { address, copies: [] }, inserts: ["Map"] }]);
});

it("holds a reminder when the upgraded workflow would send it to the tutor instead of the student", async () => {
  const { workflows, pending } = workflowQueue();
  const reminders: string[] = [];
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
  assert.isString(first);
  expect(response.headers.get("Set-Cookie")?.split("; ")).toEqual(
    expect.arrayContaining([
      `__Host-pakshi-guest=${first}`,
      "Max-Age=31536000",
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      "Secure",
    ]),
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
  const { handle } = openSite(site);
  const input = { eventId: "e1", collection: "enquiries", record: { id: "r1", name: "Asha" } };
  expect(await handle("event:form.submitted:Tell the desk", input, "e1")).toMatchObject({
    failed: expect.stringContaining("Use site.system.data.notes."),
  });
});

it("tells a job that reads the shop's markets where the business has them", async () => {
  const site = defineSite({
    name: "Saanjh",
    timeZone: "Europe/London",
    languages: ["en-GB"],
    email: { from: "hello@saanjh.example" },
    payments: { currencies: { GBP: "stripe" } },
    shop: { deliverTo: ["GB"] },
    data: {},
  });
  inHandlers(() => {
    site.job("check markets", {
      cron: "0 6 * * *",
      async run() {
        await site.shop.markets();
      },
    });
  });
  expect(await openSite(site).handle("job:check markets", {}, "j1")).toMatchObject({
    failed: expect.stringContaining("site.system.shop."),
  });
});

it("runs a handler for the Runtime alone, without a visitor and with the name of its run", async () => {
  const site = makeSite();
  inHandlers(() => {
    site.on("form.submitted", {
      name: "Tell the desk",
      async run({ record, eventId }) {
        await site.system.email.send({
          to: { staff: "enquiries.read" },
          subject: `${record.name}, ${record.createdAt.getUTCFullYear()}`,
          text: `${eventId} ${site.url("/desk")}`,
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
  expect(calls.some(({ call }) => call === "email.send")).toBe(false);

  expect(await handle("event:form.submitted:Tell the desk", input, "e1")).toEqual({ ok: null });
  expect(calls).toMatchObject([
    {
      call: "email.send",
      visitor: null,
      run: "e1",
      input: {
        to: { staff: "enquiries.read" },
        subject: "Asha, 2027",
        parts: [{ text: "e1 https://saanjh.example/desk" }],
      },
    },
  ]);
  expect((await readDefinition()).handlers.events).toEqual([
    { event: "form.submitted", name: "Tell the desk" },
  ]);
});

it("distinguishes a skipped local time from an unexpected staff action failure", async () => {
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

  expect(await handle("action:notes.move", { staff })).toMatchObject({
    ok: {
      refused: {
        _tag: "Refusal",
        code: "invalid",
        message: expect.stringContaining("01:30"),
      },
    },
  });
  expect(await handle("action:notes.break", { staff })).toEqual({ failed: "No such room." });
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
    answer: () => ({
      id: "n1",
      title: "बाढ़",
      language: "hi",
      slug: "नया",
      url: { $path: "/hi/news/नया" },
    }),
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
  expect((await visit(title, "", "/hi/other")).result).toEqual({ id: "n1", title: "बाढ़" });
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
  const own = openSite(site, {
    pages: async () =>
      new Response("<urlset/>", { headers: { "Content-Type": "application/xml" } }),
  });
  expect(await (await own.open("/sitemap.xml")).text()).toBe("<urlset/>");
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
    expect((await response.text()).includes("/pakshi/preview/end")).toBe(Boolean(Cookie));
    expect(response.headers.get("Cache-Control")?.includes("no-store") ?? false).toBe(
      Boolean(Cookie),
    );
    expect(response.headers.get("X-Robots-Tag")).toBe(Cookie ? "noindex" : null);
  }
});

it("queries the entire spring Sunday in London without including Monday", () => {
  const site = makeSite();
  expect(site.dayRange("2027-03-28")).toEqual({
    gte: new Date("2027-03-28T00:00Z"),
    lt: new Date("2027-03-28T23:00Z"),
  });
  expect(() => site.dayRange("2027-02-29")).toThrow(
    expect.objectContaining({
      message: expect.stringContaining("calendar day"),
      fix: expect.stringContaining("site.dayRange("),
    }),
  );
});

it("keeps a standalone workflow when an older Runtime cannot record the attempt", async () => {
  const site = makeSite();
  const { workflows, pending } = workflowQueue();
  const reminder = inHandlers(() =>
    site.workflow("reminder", {
      input: { student: field.text() },
      async run() {},
    }),
  );
  const { visit, calls } = openSite(site, {
    isOnline: "standalone",
    workflows,
    answer: () => ({ failed: "Unknown operation" }),
  });
  await visit(() => reminder.start({ student: "Asha" }, { id: "cello" }));
  expect(pending).toMatchObject([{ payload: { input: { student: "Asha" } } }]);
  expect(calls.find(({ call }) => call === "workflows.attempted")?.input).toEqual({
    restart: false,
  });
});

it("keeps a pending staff restart until the host confirms the workflow resumed", async () => {
  const site = makeSite();
  inHandlers(() => site.workflow("reminder", { input: {}, async run() {} }));
  let resumed = false;
  const { handle } = openSite(site, {
    workflows: {
      ...workflowQueue().workflows,
      async get() {
        return {
          status: async () =>
            resumed ? { status: "waiting", restarted: true } : { status: "errored" },
          async restart() {
            throw new Error("The workflow restart has not been confirmed.");
          },
        };
      },
    },
  });
  const retry = () => handle("workflow:reminder", { id: "appointment", from: null });
  expect(await retry()).toEqual({ failed: "The workflow restart has not been confirmed." });
  resumed = true;
  expect(await retry()).toEqual({ ok: null });
});
