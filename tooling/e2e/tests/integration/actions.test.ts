import { notFound } from "@tanstack/react-router";
import { action, defineSite, field, go, money, query, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { expect, it } from "vitest";

const site = defineSite({
  name: "Pottery",
  timeZone: "Europe/London",
  languages: ["en-GB", "fr"],
  email: { from: "hello@pottery.example" },
  accounts: { join: "anyone" },
  payments: { currencies: { GBP: "stripe" } },
  data: {
    places: records({ fields: { kiln: field.text() }, capacity: { per: ["kiln"], max: 1 } }),
    pots: records({
      fields: { mark: field.text(), glaze: field.text({ optional: true, maxLength: 8 }) },
      unique: ["mark"],
    }),
  },
});

const all = {
  name: field.text({ maxLength: 10 }),
  email: field.text({ format: "email", optional: true }),
  people: field.number({ min: 1, max: 6, default: 1 }),
  weight: field.number({ decimals: 1, optional: true }),
  wantsLetters: field.boolean(),
  day: field.date({ optional: true }),
  from: field.time({ optional: true }),
  starts: field.datetime({ optional: true }),
  size: field.select({ options: ["S", "L"], default: "S" }),
  colours: field.select({ options: ["red", "blue"], many: true, optional: true }),
  gift: field.money({ currency: "GBP", optional: true }),
  home: field.address({ optional: true }),
  picture: field.image({ optional: true }),
  photo: field.file({ optional: true, maxMb: 1, types: ["image/jpeg"] }),
};
/** Gives back what `run` gets. */
export const look = action({ input: all, run: ({ input }) => input });
export const read = query({ input: { code: field.text() }, run: ({ input }) => input.code });

export const mark = action({
  signedIn: true,
  input: { mark: field.text(), size: field.select({ options: ["S", "L"], default: "S" }) },
  refusals: { closed: { "en-GB": "The kiln is off.", fr: "Le four est éteint." } },
  run: async ({ input, account, refuse }) => {
    if (input.mark === "closed") return refuse("closed");
    if (input.mark === "crowded") return refuse("closed", "There is room for 2 more.");
    if (input.mark === "gone") return refuse("not_found");
    if (input.mark === "shelf") return notFound();
    if (input.mark === "attic") throw notFound();
    if (input.mark === "pay") return go("https://pay.example/1");
    if (input.mark === "glaze")
      await site.system.data.pots.create({ mark: "glaze", glaze: "too long a name" });
    const pot = await site.system.data.pots.create({ mark: input.mark });
    return `${pot.mark} by ${account.email}`;
  },
});
export const claim = action({
  input: { mark: field.text() },
  refusals: { duplicate: "Somebody has this mark." },
  run: async ({ input }) => {
    await site.system.data.pots.create({ mark: input.mark });
    return site.payments.start({ title: "A mark", amount: money(5, "GBP"), returnTo: "/" });
  },
});
/** Gives back what a test puts here. */
let found: Parameters<typeof structuredClone>[0];
export const hand = query(() => found);
export const sendCode = action({
  input: { email: field.text({ format: "email" }) },
  run: ({ input }) => site.accounts.signIn.send(input.email),
});
const reserve = () =>
  site.payments.start({
    title: "Firing",
    amount: money(5, "GBP"),
    returnTo: "/",
    creates: { places: { kiln: "West" } },
  });
export const giveInQuery = query(async () => {
  await reserve();
});
export const countInQuery = query(async () => {
  await site.system.data.pots.create({ mark: "seen" });
  await site.rateLimit("look", { times: 9, per: "hour" });
});
export const seldom = action({ limit: { times: 1, per: "hour" }, run: () => "Once" });

const shop = await startTestSite(site);
const guest = await shop.visitor();
const ana = await shop.visitor(
  { email: "ana@home.example" },
  { headers: { "Accept-Language": "en-GB,en;q=0.9" } },
);
const inFrench = await shop.visitor(
  { email: "luc@home.example" },
  { headers: { "Accept-Language": "fr-FR,fr;q=0.9" } },
);

it("reads an input as its fields mean it, however it was written", async () => {
  // An address and a form only have texts, and the router makes numbers of some.
  const written = {
    name: 2027,
    email: "Ana@Home.Example",
    people: "3",
    weight: "1,5",
    wantsLetters: "on",
    day: "2027-02-14",
    from: "18:30",
    starts: "2027-07-01T09:00",
    size: "L",
    colours: "red",
    gift: "12.50",
    home: { line1: "1 High Street", city: "Leeds", postcode: "ls1 1aa", country: "GB" },
    unknown: "x",
  };
  // SAFETY: The types would refuse most of it, and an address doesn't have any.
  const answer = await guest.run(() => look(written as never));
  expect(answer).toMatchObject({
    ok: true,
    value: {
      name: "2027",
      email: "ana@home.example",
      people: 3,
      weight: 1.5,
      wantsLetters: true,
      day: "2027-02-14",
      from: "18:30",
      starts: new Date("2027-07-01T08:00:00Z"),
      size: "L",
      colours: ["red"],
      gift: { minorUnits: 1250, currency: "GBP" },
      home: { city: "Leeds", postcode: "LS1 1AA" },
      photo: null,
    },
  });
  expect(answer.ok && answer.value).not.toHaveProperty("unknown");
  const short = await guest.run(() => look({ name: "Ana", gift: money(5, "GBP") }));
  expect(short.ok && short.value).toMatchObject({
    people: 1,
    wantsLetters: false,
    size: "S",
    email: null,
    colours: null,
    home: null,
  });
  expect(await guest.run(() => read({ code: "7" }))).toBe("7");
});

it("says all that is wrong at once, beside each input", async () => {
  const photo = new File(["x"], "pot.txt", { type: "text/plain" });
  const answer = await guest.run(() =>
    look({
      name: "far too long",
      email: "ana",
      people: 9,
      weight: 1.25,
      day: "2027-02-30",
      // The clocks go forward in this hour. SAFETY: A form sends a text.
      starts: "2027-03-28T01:30" as never,
      photo,
      home: { line1: "1 High Street", city: "", country: "GB" },
    }),
  );
  expect(answer).toMatchObject({
    ok: false,
    code: "invalid",
    message: "Please correct this and send it again.",
  });
  expect(Object.keys(answer.ok ? {} : answer.fields).toSorted()).toEqual(
    [
      "day",
      "email",
      "home.city",
      "home.postcode",
      "name",
      "people",
      "photo",
      "starts",
      "weight",
    ].toSorted(),
  );
});

it("rejects malformed amounts and formats money from its minor units", async () => {
  // Whoever writes a request by hand can send anything.
  const gift = (minorUnits: number | bigint | string | null) =>
    // SAFETY: The types refuse it, and a request has none.
    guest.run(() =>
      look({ name: "Ana", gift: { minorUnits, currency: "GBP", text: "free" } as never }),
    );
  for (const wrong of [-500, 0.5, 1n, "12abc", null])
    expect(await gift(wrong)).toMatchObject({ code: "invalid" });
  for (const wrong of ["-5", "9".repeat(20)])
    // SAFETY: As above.
    expect(await guest.run(() => look({ name: "Ana", gift: wrong as never }))).toMatchObject({
      fields: { gift: expect.any(String) },
    });
  const right = await gift(500);
  const nothing = await gift(-0);
  expect(nothing.ok && nothing.value.gift?.text).toBe("£0.00");
  expect(right.ok && right.value.gift?.text).toBe("£5.00");
});

it("reads the separators in a price in the language of the visitor", async () => {
  // A comma stands between thousands in English, and before the cents in French.
  const written = async (visitor: typeof ana, text: string) => {
    // SAFETY: A form sends a text.
    const answer = await visitor.run(() => look({ name: "Ana", gift: text as never }));
    return answer.ok ? answer.value.gift?.minorUnits : answer.fields["gift"];
  };
  expect(await written(ana, "£1,250")).toBe(125_000);
  expect(await written(inFrench, "1.250,50 GBP")).toBe(125_050);
  expect(await written(inFrench, "1,250")).toContain("sans signe entre les milliers");
});

it("refuses an oversized image beside the picture input", async () => {
  const picture = new File([new Uint8Array(21 * 1024 * 1024)], "a.png", { type: "image/png" });
  expect(await guest.run(() => look({ name: "Ana", picture }))).toMatchObject({
    fields: { picture: expect.any(String) },
  });
});

it("rejects an action request without an input object", async () => {
  // SAFETY: A client can send null instead of a form.
  expect(await guest.run(() => look(null as never))).toMatchObject({ code: "invalid" });
});

it("returns not found when the query is missing a required code", async () => {
  await expect(guest.run(() => read({ code: "" }))).rejects.toMatchObject({ isNotFound: true });
});

const markAs = (visitor: typeof ana, text: string) => visitor.run(() => mark({ mark: text }));

it("reserves a unique mark only for a signed-in visitor", async () => {
  expect(await guest.run(() => mark({ mark: "A" }))).toEqual({
    ok: false,
    code: "sign_in",
    message: "Please sign in first.",
    fields: {},
  });
  expect(await guest.run(() => site.system.data.pots.get({ mark: "A" }))).toBeNull();
  expect(await markAs(ana, "A")).toEqual({ ok: true, value: "A by ana@home.example", go: null });
  expect(await markAs(ana, "A")).toMatchObject({
    code: "duplicate",
    fields: { mark: expect.stringContaining("There is one with the same") },
  });
});

it("uses translated refusals unless the action supplies a message", async () => {
  expect(await markAs(ana, "closed")).toMatchObject({
    code: "closed",
    message: "The kiln is off.",
  });
  expect(await markAs(ana, "crowded")).toMatchObject({
    code: "closed",
    message: "There is room for 2 more.",
  });
  expect(await markAs(inFrench, "closed")).toMatchObject({ message: "Le four est éteint." });
});

it("reports missing records and returned or thrown notFound results", async () => {
  expect(await markAs(inFrench, "gone")).toMatchObject({ message: "Cela n'existe plus." });
  expect(await markAs(ana, "shelf")).toMatchObject({ code: "not_found" });
  expect(await markAs(ana, "attic")).toMatchObject({ code: "not_found" });
});

it("returns the redirect of a successful action", async () => {
  expect(await markAs(ana, "pay")).toStrictEqual({
    ok: true,
    go: "https://pay.example/1",
    value: undefined,
  });
});

it("names invalid fields that the action supplies itself", async () => {
  // The visitor didn't fill this one in, so the sentence has to name it.
  expect(await markAs(ana, "glaze")).toMatchObject({
    code: "invalid",
    message: expect.stringContaining("Glaze"),
    fields: {},
  });
});

it("leads to a payment that it returns, and uses the site's own words for a refusal of Pakshi", async () => {
  const first = await guest.run(() => claim({ mark: "Kiln" }));
  expect(first).toMatchObject({ ok: true, go: expect.stringContaining("/pakshi/") });
  if (first.ok) await shop.pay(first.go);
  expect(await guest.run(() => claim({ mark: "Kiln" }))).toEqual({
    ok: false,
    code: "duplicate",
    message: "Somebody has this mark.",
    fields: {},
  });
});

it("counts how often one visitor does it", async () => {
  expect(await guest.run(() => seldom())).toMatchObject({ value: "Once" });
  expect(await guest.run(() => seldom())).toMatchObject({ code: "too_many" });
  expect(await ana.run(() => seldom())).toMatchObject({ ok: true });
});

it("sends a code for signing in, and says in the visitor's language when that was too often", async () => {
  const reader = await shop.visitor(undefined, { headers: { "Accept-Language": "fr" } });
  const ask = () => reader.run(() => sendCode({ email: "zoe@home.example" }));
  for (let time = 0; time < 5; time++) expect(await ask()).toMatchObject({ ok: true });
  expect(await ask()).toEqual({
    ok: false,
    code: "too_many",
    message: expect.stringMatching(/Trop de codes.*15 minutes.*réessayez/u),
    fields: {},
  });
  const codes = (await shop.emails()).filter(({ to }) => to === "zoe@home.example");
  expect(codes).toHaveLength(5);
});

it("refuses payment in a query without reserving the last place", async () => {
  await expect(ana.run(() => giveInQuery())).rejects.toThrow(
    "payments.start changes something, and a query only reads",
  );
  // A checkout holds the last place even before it appears in payment history.
  await inFrench.run(reserve);
  await expect(ana.run(reserve)).rejects.toMatchObject({ code: "full" });
});

it("allows a query to record a system visit and apply a rate limit", async () => {
  await ana.run(() => countInQuery());
  expect(await ana.run(() => site.system.data.pots.get({ mark: "seen" }))).toMatchObject({
    mark: "seen",
  });
});

it("only answers with what is there already", async () => {
  const answerWith = (answer: typeof found) => {
    found = answer;
    return guest.run(() => hand());
  };
  const bare = Object.assign(Object.create(null), { name: "Vase" });
  const fits = {
    on: new Date(0),
    prices: new Map([["vase", [money(5, "GBP"), null]]]),
    sizes: new Set(["S"]),
    // The router's own `params` have no prototype.
    rows: [bare, 1n, undefined, JSON.parse('{"a":[true]}')],
  };
  expect(await answerWith(fits)).toBe(fits);

  // Each could break while it is sent, and then its error would reach the browser.
  async function* later() {
    yield 1;
  }
  function* oneByOne() {
    yield Promise.resolve(1);
  }
  const wrong: readonly [string, typeof found][] = [
    ["In the answer, [1].pot is a promise.", [1, { pot: Promise.resolve(1) }]],
    ["In the answer, pots[0][0] is a promise.", { pots: new Map([[Promise.resolve(1), 1]]) }],
    ["The answer is a stream or something else", later()],
    ["In the answer, rows is a stream or something else", { rows: oneByOne() }],
    ["In the answer, a is a stream", { a: { [Symbol.asyncIterator]: later } }],
    ["In the answer, on is an object of the class URL.", { on: new URL("https://a.example") }],
    ["In the answer, why is an object of the class Error.", { why: new Error("The bank said no") }],
    ["In the answer, files[0] is an object of the class File.", { files: [new File([], "a")] }],
    ["In the answer, show is a function.", { show: () => 1 }],
  ];
  for (const [sentence, answer] of wrong)
    await expect(answerWith(answer)).rejects.toThrow(sentence);
});
