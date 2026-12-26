import { getCookie, setCookie } from "@tanstack/react-start/server";
import { content, defineSite, field, form, money, records, refused, single } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "La Vigie",
  timeZone: "Indian/Mauritius",
  languages: ["fr", "en"],
  email: { from: "redaction@lavigie.example" },
  accounts: { join: "anyone" },
  data: {
    hours: single({ fields: { opens: field.time({ default: "09:00" }) } }),
    fees: single({
      fields: {
        month: field.money({ currency: "MUR", default: money(250, "MUR") }),
        until: field.date({ default: "2031-12-31" }),
      },
    }),
    stories: content({
      fields: {
        title: field.text({ translated: true }),
        section: field.text(),
        body: field.richText({
          translated: true,
          blocks: { fact: { label: "Fait", fields: { text: field.text(), at: field.datetime() } } },
        }),
      },
    }),
    readers: records({
      owned: true,
      whenAccountDeleted: "delete",
      fields: { paper: field.text(), contract: field.file({ optional: true }) },
    }),
    notes: records({
      owned: true,
      whenAccountDeleted: "delete",
      moderated: true,
      fields: { words: field.text() },
    }),
    tips: form({
      fields: {
        message: field.text(),
        seen: field.datetime({ optional: true }),
        cost: field.money({ currency: "MUR", optional: true }),
        kinds: field.select({ options: ["Sea", "Road", "Money"], many: true }),
      },
      notify: "staff",
    }),
  },
});
const local = await startTestSite(site, { now: "2031-04-20" });
afterAll(() => local.stop());

it("starts on the day that a test chooses, and lets people sign in there", async () => {
  expect(site.today()).toBe("2031-04-20");
  const asha = await local.visitor({ email: "asha@example.com" });
  await asha.run(() => site.data.readers.create({ paper: "Saturday" }));
  const [first] = await asha.run(() => site.data.readers.all());
  expect(first?.createdAt.toISOString()).toMatch(/^2031-04-19T20:0/u);
});

it("publishes formatted text, and a translation of the same entry", async () => {
  const at = new Date("2031-04-01T08:00:00Z");
  const { id } = await local.publish(
    "stories",
    {
      title: "Un quai",
      section: "Port",
      body: ["Il ouvre.\n\nEnfin.", { type: "fact", text: "Le port paie", at }],
    },
    { language: "fr" },
  );
  await local.publish("stories", { title: "A quay", body: "It opens." }, { id, language: "en" });
  const visitor = await local.visitor();
  const read = (language: "en" | "fr") =>
    visitor.run(() => site.data.stories.get({ id }, { language }));

  expect(await read("fr")).toMatchObject({
    title: "Un quai",
    languages: ["fr", "en"],
    body: { plain: expect.stringContaining("Il ouvre.\nEnfin.") },
  });
  expect(await read("en")).toMatchObject({
    title: "A quay",
    section: "Port",
    body: { plain: "It opens." },
  });
});

it("publishes a single in which nothing is translated in all languages at once", async () => {
  await local.publish("hours", { opens: "10:30" });
  const visitor = await local.visitor();
  expect(await visitor.run(() => site.data.hours.get())).toMatchObject({ opens: "10:30" });
  const english = await visitor.run(() => site.data.hours.get({ language: "en" }));
  expect(english.opens).toBe("10:30");
});

it("gives a single its amounts and days before anybody publishes it", async () => {
  const visitor = await local.visitor();
  const { month, until } = await visitor.run(() => site.data.fees.get());
  expect(month).toMatchObject({ minorUnits: 25_000, currency: "MUR" });
  expect(until).toBe("2031-12-31");
});

it("sends a form as a visitor, tells staff, and says what is wrong with one", async () => {
  const seen = new Date("2031-04-19T08:30:00Z");
  await local.submit("tips", {
    message: "The quay is sinking",
    seen,
    cost: money(1250.5, "MUR"),
    kinds: ["Sea", "Money"],
  });
  const visitor = await local.visitor();
  const { items } = await visitor.run(() => site.system.data.tips.list({ limit: 10 }));
  expect(items).toMatchObject([
    {
      message: "The quay is sinking",
      seen,
      cost: { minorUnits: 125_050 },
      kinds: ["Sea", "Money"],
    },
  ]);
  expect(await local.emails()).toMatchObject([
    { to: "developer@example.com", text: expect.stringContaining("The quay is sinking") },
  ]);

  const error = await local
    .submit("tips", { message: "", kinds: [] })
    .catch((cause: Error) => cause);
  if (!refused(error, "invalid")) throw error;
  expect(error.fields).toEqual({
    message: "Remplissez ce champ.",
    kinds: "Ajoutez-en au moins 1. Il n'y en a pas encore.",
  });
});

it("keeps the cookies of a visitor from one call to the next, until they end", async () => {
  const visitor = await local.visitor(undefined, {
    headers: { cookie: "size=large; theme=light" },
  });
  await visitor.run(() => setCookie("theme", "dark", { maxAge: 3600 }));
  const read = () => visitor.run(() => [getCookie("size"), getCookie("theme")]);
  expect(await read()).toEqual(["large", "dark"]);
  await local.advance("2 hours");
  expect(await read()).toEqual(["large", undefined]);
});

it("signs a visitor out for all that they do afterwards", async () => {
  const ravi = await local.visitor({ email: "ravi@example.com" });
  await ravi.run(() => site.accounts.signOut());
  expect(await ravi.run(() => site.accounts.current())).toBeNull();
});

it("opens a private file only for whose it is, at the address that the site gives", async () => {
  const asha = await local.visitor({ email: "asha@example.com" });
  const contract = new File(["You pay in May."], "contract.txt", { type: "text/plain" });
  await asha.run(() => site.data.readers.create({ paper: "Monday", contract }));
  const [mine] = await asha.run(() => site.data.readers.all({ where: { paper: "Monday" } }));
  const address = mine?.contract?.url ?? "";
  expect(await (await asha.fetch(address)).text()).toBe("You pay in May.");
  const stranger = await local.visitor();
  expect((await stranger.fetch(address)).ok).toBe(false);
});

it("adds a person without an email address, to whom a record can belong", async () => {
  const { id } = await local.addPerson({ name: "Marie Bholah", phone: "+230 5123 4567" });
  const visitor = await local.visitor();
  await visitor.run(() => site.system.data.readers.create({ accountId: id, paper: "Sunday" }));
  const { items } = await visitor.run(() =>
    site.system.data.readers.list({ where: { accountId: id }, limit: 10 }),
  );
  expect(items).toMatchObject([{ paper: "Sunday" }]);
});

it("keeps staff signed in when the clock moves past the end of their session", async () => {
  await local.advance("40 days");
  await local.publish("hours", { opens: "11:00" });
  const visitor = await local.visitor();
  expect(await visitor.run(() => site.data.hours.get())).toMatchObject({ opens: "11:00" });
});

it("approves a record, which everybody reads from then on", async () => {
  const asha = await local.visitor({ email: "asha@example.com" });
  const stranger = await local.visitor();
  const { id } = await asha.run(() => site.data.notes.create({ words: "Good paper" }));
  const readAll = () => stranger.run(async () => site.data.notes.all());
  expect(await readAll()).toEqual([]);
  await local.approve("notes", id);
  expect(await readAll()).toMatchObject([{ words: "Good paper", accountId: null }]);
});
