import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const studio = {
  names: { media: "Photos" },
  menu: [
    { collection: "lessons" },
    { group: "Desk", items: [{ collection: "visits" }, { report: "months" }] },
    { group: "Website", items: [{ collection: "news" }, "media"] },
  ],
} as const;
const lessons = { made: "content", fields: { title: { kind: "text" } } } as const;
const school = siteOf({
  studio,
  roles: { teacher: { label: "Teacher", can: ["lessons.edit"] } },
  collections: {
    lessons,
    news: { made: "content", fields: { title: { kind: "text" } } },
    visits: { made: "records", fields: { family: { kind: "text" } } },
  },
  handlers: {
    events: [],
    jobs: [],
    actions: [],
    workflows: [],
    reports: [{ name: "months", label: "Months", needs: "visits.read", columns: {} }],
  },
});

it("gives everybody the menu of the site, without the names of what they may not see", async () => {
  await openSite(school);
  const olga = await openAsOwner("Olga");
  expect(await olga.call("studio.open", {})).toMatchObject(studio);
  const tom = await openAsColleague(olga, "Tom", "teacher");
  expect((await tom.call("studio.open", {})).menu).toEqual([
    { collection: "lessons" },
    { group: "Website", items: ["media"] },
  ]);
});

it("refuses a release whose menu names something that the release no longer has", async () => {
  await openSite(school);
  const deployer = await openDeployer("https://studio.example");
  const next = siteOf({ studio, collections: { lessons } });
  const answer = await deployer.post("/deploy/prepare", JSON.stringify(next));
  expect(answer.ok).toBe(false);
  const said = await answer.text();
  expect(said).toContain('studio.menu has the collection \\"visits\\". The site has lessons.');
  expect(said).toContain('studio.menu has the report \\"months\\"');
});
