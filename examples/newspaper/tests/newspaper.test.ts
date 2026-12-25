import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { askForLetter } from "../src/letter";
import { site } from "../src/site";

const local = await startTestSite(site, { now: "2026-12-24" });
afterAll(() => local.stop());

const { id: author } = await local.publish(
  "authors",
  { name: "Nadia Peerbaye" },
  { language: "fr" },
);

const publish = (title: string) =>
  local.publish(
    "stories",
    { title, section: "Politique", authorIds: [author] },
    { language: "fr" },
  );

const linkIn = (text = "", path: string) =>
  new RegExp(`https?://[^/]+/(${path}/\\S+)`).exec(text)?.[1] ?? "";

const visitor = await local.visitor();
const open = async (path: `/${string}`) => (await visitor.fetch(path)).text();

const lettersTo = async (address: string) =>
  (await local.emails()).filter(
    ({ to, subject }) => to === address && subject.startsWith("La Vigie"),
  );

it("shows a story that has no translation in the English edition, and says so", async () => {
  await publish("Le conseil vote ce soir");
  const page = await (await visitor.fetch("/en")).text();
  expect(page).toContain("Le conseil vote ce soir");
  expect(page).toContain("In French");
});

it("puts the red line on every page, and takes it off", async () => {
  const line = "Alerte cyclone de classe 3";
  await local.publish("alert", { shown: true, text: line }, { language: "fr" });
  for (const path of ["/fr", "/en", "/fr/politique", "/en/informer"] as const)
    expect(await (await visitor.fetch(path)).text()).toContain(line);

  await local.publish("alert", { shown: false, text: line }, { language: "fr" });
  expect(await (await visitor.fetch("/fr")).text()).not.toContain(line);
});

it("sends the letter at 6:30 to readers who confirmed, until they stop it", async () => {
  await publish("Le marché rouvre");
  await visitor.run(() => askForLetter("asha@example.com", "en"));
  await visitor.run(() => askForLetter("not-confirmed@example.com", "fr"));

  const [question] = (await local.emails()).filter(({ to }) => to === "asha@example.com");
  await visitor.fetch(`/${linkIn(question?.text, "lettre/confirmer")}`, {
    method: "POST",
    body: new FormData(),
    redirect: "manual",
  });

  await local.advance(new Date("2026-12-24T06:29+04:00"));
  expect(await lettersTo("asha@example.com")).toEqual([]);
  await local.advance("5 minutes");
  const [letter, ...more] = await lettersTo("asha@example.com");
  expect(letter?.text).toContain("Le marché rouvre (In French)");
  expect(more).toEqual([]);
  expect(await lettersTo("not-confirmed@example.com")).toEqual([]);

  const stop = linkIn(letter?.text, "lettre/arreter");
  // A mail program that looks at the link must not end the letter.
  await open(`/${stop}`);
  await local.advance("1 days");
  expect(await lettersTo("asha@example.com")).toHaveLength(2);

  // Mail services take a redirect for a failure.
  const answer = await visitor.fetch(`/${stop}`, {
    method: "POST",
    body: new URLSearchParams({ "List-Unsubscribe": "One-Click" }),
    redirect: "manual",
  });
  expect(answer.status).toBe(200);
  await local.advance("1 days");
  expect(await lettersTo("asha@example.com")).toHaveLength(2);
});
