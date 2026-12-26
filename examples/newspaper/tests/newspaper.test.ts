import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { site } from "../src/site";

const local = await startTestSite(site, { now: "2026-12-24" });
afterAll(() => local.stop());
const visitor = await local.visitor();

const { id: author } = await local.publish(
  "authors",
  { name: "Nadia Peerbaye" },
  { language: "fr" },
);

const publish = (title: string) =>
  local.publish(
    "stories",
    { title, section: "Politique", authorIds: [author], body: "Le vote est à dix-huit heures." },
    { language: "fr" },
  );

const open = async (path: `/${string}`) => (await visitor.fetch(path)).text();

it("shows a story in the reader's language, or in French with a note", async () => {
  const { id } = await publish("Le conseil vote ce soir");
  const before = await open("/en");
  expect(before).toContain("Le conseil vote ce soir");
  expect(before).toContain("In French");

  await local.publish(
    "stories",
    { title: "The council votes tonight", body: "The vote is at six." },
    { id, language: "en" },
  );
  const after = await open("/en");
  expect(after).toContain("The council votes tonight");
  expect(after).not.toContain("Le conseil vote ce soir");
  const french = await visitor.fetch("/en/articles/le-conseil-vote-ce-soir", {
    redirect: "manual",
  });
  expect(french.status).toBe(301);
  expect(french.headers.get("Location")).toMatch(/\/en\/articles\/the-council-votes-tonight$/);
});

it("puts the red line on every page, in French until it is translated, and takes it off", async () => {
  const { id } = await local.publish(
    "alert",
    { shown: true, text: "Alerte cyclone de classe 3" },
    { language: "fr" },
  );
  for (const path of ["/fr", "/en", "/fr/politique", "/en/informer"] as const)
    expect(await open(path)).toContain("Alerte cyclone de classe 3");

  await local.publish("alert", { text: "Cyclone warning class 3" }, { id, language: "en" });
  expect(await open("/en")).toContain("Cyclone warning class 3");

  await local.publish("alert", { shown: false }, { id, language: "fr" });
  expect(await open("/fr")).not.toContain("Alerte cyclone");
  expect(await open("/en")).not.toContain("Cyclone warning");
});

it("tells the editors that a tip came, and never what it says", async () => {
  await local.submit("tips", {
    message: "Le contrat de la digue est signé depuis mars.",
    contact: "quai-c@example.com",
  });
  await local.advance("1 minute");
  const notices = (await local.emails()).filter(({ to }) => to === "developer@example.com");
  expect(notices).toHaveLength(1);
  expect(notices[0]?.text).not.toMatch(/digue|quai-c/);
});
