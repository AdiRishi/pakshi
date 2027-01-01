import type { Json } from "@repo/definition/wire";
import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import { env } from "cloudflare:workers";
import { action, content, defineSite, field, form, records } from "pakshi";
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
        featured: field.boolean({ default: false }),
        credit: field.text({ optional: true, translated: true }),
      },
    }),
    sessions: records({
      fields: {
        who: field.text(),
        day: field.date(),
        price: field.number(),
        paid: field.boolean({ default: false }),
        breaks: field.list({ optional: true, fields: { at: field.text() } }),
      },
    }),
    letters: form({ fields: { from: field.text(), text: field.text({ multiline: true }) } }),
    tips: form({ fields: { message: field.text() }, staffQuestions: true }),
    log: records({ fields: { what: field.text() } }),
  },
});

let isAway = false;
site.check("articles", async ({ entry, before, language, refuse }) => {
  if (isAway) throw new Error("The archive is away.");
  // Without a return, as somebody writes it who knows a throw from elsewhere.
  if (entry.title === "Silence") refuse(`Keep the published title: ${before?.title}`);
  if (entry.photo && !entry.credit) return refuse({ credit: "Who took the photo?" });
  if (entry.featured && !before?.featured) {
    const others = await site.system.data.articles.count({ where: { featured: true }, language });
    if (others) refuse("Another story is featured.");
  }
});
/** What a page of the site does, and what a rule must not do with it. */
export const noteDown = action(() => site.system.data.log.create({ what: "asked" }));
site.check("sessions", async ({ entry, before, refuse }) => {
  if (entry.who === "Slow") await new Promise((resolve) => setTimeout(resolve, 4000));
  if (entry.who === "Broken") throw new Error("The calendar is away.");
  if (entry.who === "Writes") await noteDown();
  if (entry.who === "Speechless") refuse("");
  if (entry.who === "Break") refuse({ "breaks.2.at": "Nobody is there then." });
  if (entry.day === "2027-12-25") refuse({ day: "We are closed." });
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
  const visitor = await local.visitor();
  const read = (language: "en" | "fr") =>
    visitor.run(() => site.data.articles.get({ id: entry.id }, { language }));
  const refused = {
    code: "invalid",
    problems: [
      { field: "credit", label: "Credit", language: "fr", message: "Who took the photo?" },
    ],
  };
  await expect(staff.call("content.publish", { ...both, revision })).rejects.toMatchObject(refused);
  expect(await read("en")).toBeNull();
  expect(await read("fr")).toBeNull();
  const at = Date.now() + 3_600_000;
  await expect(staff.call("content.schedule", { ...both, revision, at })).rejects.toMatchObject(
    refused,
  );
  ({ revision } = await staff.call("content.publish", { ...entry, languages: ["en"], revision }));
  expect(await read("fr")).toBeNull();

  revision = await save("storm", "en", { title: "Silence" }, revision);
  await expect(
    staff.call("content.publish", { ...entry, languages: ["en"], revision }),
  ).rejects.toThrow("Keep the published title: Storm");
  expect(await read("en")).toMatchObject({
    title: "Storm",
    url: "https://site.test/en/news/storm",
  });
});

it("asks about each language that gets something new, also if it doesn't go out itself", async () => {
  const entry = { collection: "articles", id: "fair" };
  let revision = await save("fair", "en", { title: "Fair" }, null);
  revision = await save("fair", "fr", { title: "Foire" }, revision);
  ({ revision } = await staff.call("content.publish", {
    ...entry,
    languages: ["en", "fr"],
    revision,
  }));
  revision = await save("fair", "en", { photo: true, credit: "Mira" }, revision);
  await expect(
    staff.call("content.publish", { ...entry, languages: ["en"], revision }),
  ).rejects.toMatchObject({
    problems: [{ field: "credit", language: "fr", message: "Who took the photo?" }],
  });
  const visitor = await local.visitor();
  for (const language of ["en", "fr"] as const) {
    const article = await visitor.run(() => site.data.articles.get({ id: entry.id }, { language }));
    expect(article).toMatchObject({ photo: false, credit: null });
  }
});

it("tries a plan again if the rule didn't answer", async () => {
  const revision = await save("eclipse", "en", { title: "Eclipse" }, null);
  const visitor = await local.visitor();
  const at = (await visitor.run(async () => site.now())).getTime() + 60_000;
  const entry = { collection: "articles", id: "eclipse", languages: ["en"], revision };
  await staff.call("content.schedule", { ...entry, at });
  const online = () =>
    visitor.run(() => site.data.articles.get({ id: "eclipse" }, { language: "en" }));
  isAway = true;
  await local.advance("2 minutes");
  expect(await online()).toBeNull();
  isAway = false;
  await local.advance("10 minutes");
  expect(await online()).toMatchObject({ title: "Eclipse" });
});

it("asks about one after the other, so that each sees those before it", async () => {
  const chosen: string[] = [];
  for (const title of ["One", "Two", "Three"]) {
    chosen.push(title);
    await save(title, "en", { title, featured: true }, null);
  }
  const [first = "", ...others] = chosen;
  const list = {
    collection: "articles",
    language: "en",
    show: "all" as const,
    search: null,
    where: {},
    orderBy: [],
  };
  const done = await staff.callMany(
    "content.publish",
    { collection: "articles", languages: ["en"] },
    { list, ids: [first, ...others] },
    { id: crypto.randomUUID() },
  );
  expect(done).toMatchObject({
    done: 1,
    refused: [{ message: "Another story is featured." }, { message: "Another story is featured." }],
  });
});

const createSession = (values: Record<string, Json>, id = crypto.randomUUID()) =>
  staff.call("records.create", {
    collection: "sessions",
    id,
    values: { who: "Asha", day: "2027-03-01", price: 40, ...values },
  });

it("blocks staff price edits on paid sessions but permits a site discount", async () => {
  const session = { collection: "sessions", id: crypto.randomUUID() };
  const { version } = await createSession({ who: "Ben", paid: true }, session.id);
  await expect(
    staff.call("records.change", { ...session, values: { price: 50 }, version }),
  ).rejects.toThrow("This session is paid. Refund it first.");
  await local.press("sessions", "discount", session.id);
  const visitor = await local.visitor();
  expect(await visitor.run(() => site.system.data.sessions.get({ id: session.id }))).toMatchObject({
    price: 20,
  });
});

it("checks the day again when staff restore a session moved by site code", async () => {
  const session = { collection: "sessions", id: crypto.randomUUID() };
  await createSession({}, session.id);
  const visitor = await local.visitor();
  await visitor.run(() => site.system.data.sessions.update(session.id, { day: "2027-12-25" }));
  await staff.call("records.delete", { ...session, forever: false });
  await expect(staff.call("records.bring_back", session)).rejects.toMatchObject({
    problems: [{ field: "day", message: "We are closed." }],
  });
});

it("points to the invalid time on the second break", async () => {
  const breaks = [{ at: "ten" }, { at: "noon" }];
  await expect(createSession({ who: "Break", breaks })).rejects.toMatchObject({
    problems: [{ field: "breaks", path: "breaks.2.at", label: "Breaks, 2, At" }],
  });
});

it.each(["Broken", "Slow", "Speechless", "Writes"])(
  "saves neither the session nor a log entry when the %s check fails",
  async (who) => {
    const visitor = await local.visitor();
    const count = () =>
      visitor.run(async () => [
        await site.system.data.sessions.count(),
        await site.system.data.log.count(),
      ]);
    const before = await count();
    await expect(createSession({ who })).rejects.toMatchObject({
      code: "too_many",
      message: expect.stringContaining("nothing was saved"),
    });
    expect(await count()).toEqual(before);
  },
);

it("checks test submissions against the questions staff currently require", async () => {
  const ask = (optional: boolean, revision: string | null) =>
    staff.call("records.save_questions", {
      collection: "tips",
      questions: [{ id: "source", field: { kind: "text", label: "Source", optional } }],
      revision,
    });
  const tip = { message: "The quay is closed" };
  const { revision } = await ask(false, null);
  await expect(local.submit("tips", tip)).rejects.toMatchObject({
    code: "invalid",
    fields: { "answers.source": expect.any(String) },
  });

  await ask(true, revision);
  await local.submit("tips", tip);
  const visitor = await local.visitor();
  expect(await visitor.run(() => site.system.data.tips.all())).toMatchObject([tip]);
});

it("tells a visitor beside the input what is wrong with a form", async () => {
  const sent = async (values: Record<string, string>) => {
    const body = new FormData();
    for (const [name, value] of Object.entries({ ...values, "pakshi.waited": "9000" }))
      body.set(name, value);
    const visitor = await local.visitor();
    const page = await visitor.run(async () => site.url("/fr/letters"));
    const response = await visitor.fetch("/pakshi/forms/letters", {
      method: "POST",
      body,
      headers: { Accept: "application/json", Referer: page },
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
