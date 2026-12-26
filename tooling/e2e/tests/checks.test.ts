import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import { env } from "cloudflare:workers";
import { content, defineSite, field, form, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A small paper",
  timeZone: "Europe/London",
  languages: ["en", "fr"],
  data: {
    articles: content({
      path: "/$language/news/$slug",
      fields: {
        title: field.text({ translated: true }),
        slug: field.slug({ from: "title", translated: true }),
        photo: field.boolean({ default: false }),
        credit: field.text({ optional: true, translated: true }),
      },
    }),
    sessions: records({
      fields: {
        who: field.text(),
        day: field.date(),
        price: field.number(),
        paid: field.boolean({ default: false }),
      },
    }),
    letters: form({ fields: { from: field.text(), text: field.text({ multiline: true }) } }),
    log: records({ fields: { what: field.text() } }),
  },
});

/** The entries that came with each call of the site, by the name of the collection. */
const asked: string[][] = [];
site.check("articles", ({ entry, before, language, refuse }) => {
  asked.push([entry.title, language, before?.title ?? "new", entry.url]);
  if (entry.title === "Silence") return refuse("The editor doesn't want silence.");
  if (entry.photo && !entry.credit) return refuse({ credit: "Who took the photo?" });
});
let together: string[] = [];
const calls: string[][] = [];
site.check("sessions", async ({ entry, before, refuse }) => {
  if (!together.length) queueMicrotask(() => calls.push(together.splice(0)));
  together.push(entry.who);
  if (entry.who === "Slow") await new Promise((resolve) => setTimeout(resolve, 4000));
  if (entry.who === "Broken") throw new Error("The calendar is away.");
  if (entry.who === "Writes") await site.system.data.log.create({ what: "asked" });
  if (before?.paid && entry.price !== before.price)
    return refuse("This session is paid. Refund it first.");
});
site.check("letters", ({ entry, language, refuse }) => {
  if (entry.text === "x") return refuse({ text: `Too short (${language})` });
  if (entry.from === "Nobody") return refuse("We don't print letters without a name.");
});
const later = site.system;
site.action("sessions", "discount", {
  label: "Half price",
  needs: "sessions.edit",
  async run({ record }) {
    await later.data.sessions.update(record.id, { price: record.price / 2 });
  },
});

const local = await startTestSite(site);
afterAll(() => local.stop());
const send = (request: Request) => env.RUNTIME.fetch(request);
const runtime = connectToRuntime({ send, address: "http://127.0.0.1", leave: async () => null });
const staff = createStaffClient({ send: runtime.askAsStaff });

const save = async (
  id: string,
  language: string,
  values: Readonly<Record<string, string | boolean>>,
  revision: string | null,
) =>
  (
    await staff.call("content.save_draft", {
      collection: "articles",
      id,
      language,
      values,
      seo: null,
      revision,
    })
  ).revision;

it("asks the site before an entry goes online, once for each language, and before a plan", async () => {
  const entry = { collection: "articles", id: "storm" };
  let revision = await save("storm", "en", { title: "Storm", photo: true, credit: "Mira" }, null);
  revision = await save("storm", "fr", { title: "Tempête" }, revision);
  const both = { ...entry, languages: ["en", "fr"] };
  const refused = {
    code: "invalid",
    problems: [
      { field: "credit", label: "Credit", language: "fr", message: "Who took the photo?" },
    ],
  };
  await expect(staff.call("content.publish", { ...both, revision })).rejects.toMatchObject(refused);
  expect(asked.splice(0)).toEqual([
    ["Storm", "en", "new", expect.stringContaining("/en/news/storm")],
    ["Tempête", "fr", "new", expect.stringContaining("/fr/news/tempete")],
  ]);
  const at = Date.now() + 3_600_000;
  await expect(staff.call("content.schedule", { ...both, revision, at })).rejects.toMatchObject(
    refused,
  );
  ({ revision } = await staff.call("content.publish", { ...entry, languages: ["en"], revision }));
  asked.splice(0);

  revision = await save("storm", "en", { title: "Silence" }, revision);
  await expect(
    staff.call("content.publish", { ...entry, languages: ["en"], revision }),
  ).rejects.toThrow("The editor doesn't want silence.");
  expect(asked).toEqual([["Silence", "en", "Storm", expect.any(String)]]);
});

it("asks about many at once in one call, and the refused one doesn't stop the others", async () => {
  const create = async (who: string, paid: boolean) => {
    const id = crypto.randomUUID();
    const values = { who, day: "2027-03-01", price: 40, paid };
    await staff.call("records.create", { collection: "sessions", id, values });
    return id;
  };
  const ids = [await create("Asha", false), await create("Ben", true), await create("Cleo", false)];
  calls.splice(0);
  const input = { collection: "sessions", values: { price: 50 } };
  const list = {
    collection: "sessions",
    show: "all" as const,
    search: null,
    where: {},
    orderBy: [],
  };
  const [first = "", ...others] = ids;
  const selection = { list, ids: [first, ...others] } as const;
  const done = await staff.callMany("records.change", input, selection, {
    id: crypto.randomUUID(),
  });
  expect(done).toMatchObject({
    done: 2,
    refused: [{ name: "Ben", message: "This session is paid. Refund it first." }],
  });
  expect(calls).toEqual([["Asha", "Ben", "Cleo"]]);

  // What the site's own code writes is up to that code.
  await local.press("sessions", "discount", ids[1] ?? "");
  const visitor = await local.visitor();
  const readBen = () => site.system.data.sessions.get({ id: ids[1] ?? "" });
  expect(await visitor.run(readBen)).toMatchObject({
    price: 20,
  });
});

it("saves nothing if the rule breaks, takes too long or wants to write", async () => {
  const create = (who: string) =>
    staff.call("records.create", {
      collection: "sessions",
      id: crypto.randomUUID(),
      values: { who, day: "2027-03-01", price: 40 },
    });
  for (const who of ["Broken", "Slow", "Writes"])
    await expect(create(who)).rejects.toMatchObject({
      code: "too_many",
      message: expect.stringContaining("nothing was saved"),
    });
  const visitor = await local.visitor();
  const [names, log] = await visitor.run(() =>
    Promise.all([site.system.data.sessions.all(), site.system.data.log.count()]),
  );
  expect(
    names.map(({ who }) => who).filter((who) => !["Asha", "Ben", "Cleo"].includes(who)),
  ).toEqual([]);
  expect(log).toBe(0);
});

it("tells a visitor beside the input what is wrong with a form", async () => {
  const sent = async (values: Record<string, string>) => {
    const body = new FormData();
    for (const [name, value] of Object.entries({ ...values, "pakshi.waited": "9000" }))
      body.set(name, value);
    const visitor = await local.visitor();
    const response = await visitor.fetch("/pakshi/forms/letters", {
      method: "POST",
      body,
      headers: { Accept: "application/json", Referer: "http://localhost/fr/letters" },
    });
    return [response.status, await response.json()];
  };
  expect(await sent({ from: "Ada", text: "x" })).toMatchObject([
    422,
    { errors: { text: "Too short (fr)" } },
  ]);
  expect(await sent({ from: "Nobody", text: "Dear paper" })).toMatchObject([
    422,
    { message: "We don't print letters without a name.", errors: {} },
  ]);
  expect(await sent({ from: "Ada", text: "Dear paper" })).toMatchObject([200, { sent: true }]);
});
