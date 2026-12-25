import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { askForLetter } from "../src/letter";
import { site } from "../src/site";

const local = await startTestSite(site);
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

const linkIn = (text: string, path: string) =>
  new RegExp(`https?://[^/]+(${path}/\\S+)`).exec(text)?.[1] ?? "";

const lettersTo = async (address: string) =>
  (await local.emails()).filter(
    ({ to, subject }) => to === address && subject.startsWith("La Vigie"),
  );

it("shows a story that has no translation in the English edition, and says so", async () => {
  await publish("Le conseil vote ce soir");
  const visitor = await local.visitor();
  const page = await (await visitor.fetch("/en")).text();
  expect(page).toContain("Le conseil vote ce soir");
  expect(page).toContain("In French");
});

it("puts the red line on every page, and takes it off", async () => {
  const visitor = await local.visitor();
  const line = "Alerte cyclone de classe 3";
  await local.publish("alert", { shown: true, text: line }, { language: "fr" });
  for (const path of ["/fr", "/en", "/fr/politique", "/en/informer"] as const)
    expect(await (await visitor.fetch(path)).text()).toContain(line);

  await local.publish("alert", { shown: false, text: line }, { language: "fr" });
  expect(await (await visitor.fetch("/fr")).text()).not.toContain(line);
});

it("sends the letter at 6:30 to readers who confirmed, until their one click", async () => {
  await publish("Le marché rouvre");
  const visitor = await local.visitor();
  await visitor.run(() => askForLetter("asha@example.com", "en"));
  await visitor.run(() => askForLetter("not-confirmed@example.com", "fr"));

  const [question] = (await local.emails()).filter(({ to }) => to === "asha@example.com");
  const confirm = linkIn(question?.text ?? "", "/lettre/confirmer");
  await visitor.fetch(`/${confirm.slice(1)}`, { method: "POST", redirect: "manual" });

  await local.advance("1 days");
  const [letter, ...more] = await lettersTo("asha@example.com");
  expect(letter?.text).toContain("Le marché rouvre (In French)");
  expect(more).toEqual([]);
  expect(await lettersTo("not-confirmed@example.com")).toEqual([]);

  const stop = linkIn(letter?.text ?? "", "/lettre/arreter");
  // A mail program that looks at the link must not end the letter.
  await visitor.fetch(`/${stop.slice(1)}`);
  await local.advance("1 days");
  expect(await lettersTo("asha@example.com")).toHaveLength(2);

  await visitor.fetch(`/${stop.slice(1)}`, { method: "POST", redirect: "manual" });
  await local.advance("1 days");
  expect(await lettersTo("asha@example.com")).toHaveLength(2);
});
