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

const open = async (path: `/${string}`) => {
  const response = await visitor.fetch(path);
  expect(response.status).toBe(200);
  return response.text();
};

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

it("links the alert to each edition and removes it in both when hidden", async () => {
  const { id: storyId } = await publish("Fermeture du port");
  await local.publish(
    "stories",
    { title: "Port closure", body: "Stay ashore." },
    { id: storyId, language: "en" },
  );
  const { id } = await local.publish(
    "alert",
    { shown: true, storyId, text: "Alerte cyclone de classe 3" },
    { language: "fr" },
  );
  for (const path of ["/fr", "/en", "/fr/politique", "/en/informer"] as const)
    expect(await open(path)).toContain("Alerte cyclone de classe 3");

  await local.publish("alert", { text: "Cyclone warning class 3" }, { id, language: "en" });
  expect(await open("/en")).toMatch(
    /href="[^"]*\/en\/articles\/port-closure"[^>]*>Cyclone warning class 3/,
  );
  expect(await open("/fr")).toMatch(
    /href="[^"]*\/fr\/articles\/fermeture-du-port"[^>]*>Alerte cyclone de classe 3/,
  );

  await local.publish("alert", { shown: false }, { id, language: "fr" });
  expect(await open("/fr")).not.toContain("Alerte cyclone");
  expect(await open("/en")).not.toContain("Cyclone warning");
});

it("tells the editors that a tip came, and never what it says", async () => {
  await local.submit("tips", {
    message: "Le contrat de la digue est signé depuis mars.",
    contact: "quai-c@example.com",
    document: new File(["%PDF-1.4"], "contrat-confidentiel.pdf", { type: "application/pdf" }),
  });
  const notices = await local.emails();
  expect(notices).toMatchObject([
    { to: "developer@example.com", subject: expect.stringContaining("Informations de lecteurs") },
  ]);
  for (const { subject, text } of notices)
    expect(`${subject} ${text}`).not.toMatch(/digue|quai-c|contrat-confidentiel/);
});

it("offers search help when the reader opens the search page without a question", async () => {
  expect(await open("/en/recherche")).toContain("Who paid for the new quay?");
});
