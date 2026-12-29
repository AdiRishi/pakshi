import { markdown } from "pakshi";
import { expect, it } from "vitest";

import { openHome } from "../../src/pages";
import { site } from "../../src/site";
import { local } from "../local";

it("updates room capacity immediately but keeps both published translations during review", async () => {
  const reader = await local.visitor();
  const { id } = await local.publish(
    "services",
    { title: "Shoulder care", body: "Ask about shoulder exercises." },
    { language: "en-GB" },
  );
  await local.publish(
    "services",
    { title: "Soins de l'épaule", body: "Demandez des exercices." },
    { id, language: "fr" },
  );
  await reader.run(async () => {
    await site.system.data.services.drafts.update(
      id,
      { body: markdown("Ask about stretching.") },
      { language: "en-GB" },
    );
    await site.system.data.rooms.create({ name: "West", places: 4 });
  });
  const page = async (language: string) => {
    const response = await reader.fetch("/?language=" + language);
    expect(response.status).toBe(200);
    return response.text();
  };

  const before = await page("en-GB");
  expect((await reader.run(() => openHome())).rooms).toMatchObject([{ name: "West", places: 4 }]);
  expect(await page("fr")).toContain("Demandez des exercices.");
  expect(before).toContain("Ask about shoulder exercises.");
  expect(before).not.toContain("Ask about stretching.");

  await local.publish("services", {}, { id, language: "en-GB" });
  expect(await page("en-GB")).toContain("Ask about stretching.");
  expect(await page("fr")).toContain("Demandez des exercices.");
});
