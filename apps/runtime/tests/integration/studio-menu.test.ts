import { createStaffClient } from "@repo/staff-client";
import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const studio = {
  names: { media: "Photos", people: "Debtors", payments: "Owed" },
  menu: [
    { collection: "lessons" },
    { group: "Desk", items: [{ collection: "visits" }, { report: "months" }, { page: "class" }] },
    { group: "Website", items: [{ collection: "news" }, "media"] },
    { group: "Bad debts", items: ["people", "payments"] },
  ],
} as const;
const lessons = { made: "content", fields: { title: { kind: "text" } } } as const;
const office = siteOf({
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  payments: { currencies: { GBP: "stripe" } },
  roles: {
    teacher: { label: "Teacher", can: ["lessons.edit"] },
    helper: { label: "Helper", can: ["visits.read"] },
  },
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
    pages: [
      { name: "class", label: "Class roll", needs: ["visits.read", "lessons.read"] },
      { name: "plan", label: "Lesson plan", needs: "lessons.read" },
    ],
    reports: [{ name: "months", label: "Months", needs: "visits.read", columns: {} }],
  },
});

const school = { ...office, studio };
const shop = { ...office, shop: { deliverTo: ["GB"], fields: {} } };

it("gives everybody the menu of the site, without the names of what they may not see", async () => {
  await openSite(school);
  const olga = await openAsOwner("Olga");
  expect(await olga.call("studio.open", {})).toMatchObject(studio);
  const tom = await openAsColleague(olga, "Tom", "teacher");
  const forTom = await tom.call("studio.open", {});
  expect(forTom.names).toEqual({ media: "Photos" });
  expect(forTom.menu).toEqual([{ collection: "lessons" }, { group: "Website", items: ["media"] }]);
  const hana = await openAsColleague(olga, "Hana", "helper");
  const forHana = await hana.call("studio.open", {});
  expect(forHana.names).toEqual({});
  expect(forHana.pages).toEqual([]);
  await expect(hana.call("studio.page", { name: "class" })).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(forHana.menu).toEqual([
    { group: "Desk", items: [{ collection: "visits" }, { report: "months" }] },
  ]);
});

it("opens the same pages for a teacher and the owner looking as that teacher", async () => {
  const desk = { page: "plan" };
  const byRole = {
    teacher: { opensOn: desk, menu: [desk, { page: "class" }, "payments"] },
    helper: { opensOn: { collection: "visits" } },
  } as const;
  await openSite({ ...school, studio: { ...studio, byRole } });
  const owner = await openAsOwner();
  const teacher = await openAsColleague(owner, "Tom", "teacher");
  const preview = createStaffClient({ send: owner.send, asRole: () => "teacher" });
  for (const person of [teacher, preview]) {
    const opened = await person.call("studio.open", {});
    expect(opened.opensOn).toEqual(desk);
    expect(opened.menu).toEqual([desk]);
    expect(opened.collections.map(({ name }) => name)).toEqual(["lessons"]);
    await expect(person.call("studio.page", { name: "class" })).rejects.toMatchObject({
      code: "not_allowed",
    });
  }
  const helper = await openAsColleague(owner, "Hana", "helper");
  expect(await helper.call("studio.open", {})).toMatchObject({
    opensOn: { collection: "visits" },
    menu: [{ group: "Desk", items: [{ collection: "visits" }, { report: "months" }] }],
  });
  expect(await owner.call("studio.open", {})).toMatchObject({ opensOn: null, menu: studio.menu });
});

const packer = { label: "Packer", can: ["visits.read"] } as const;
it.each([
  ["on the orders of a shop", shop, "orders"],
  ["on Home if the site says so", { ...shop, studio: { byRole: { packer: {} } } }, null],
  [
    "where the site says",
    { ...shop, studio: { byRole: { packer: { opensOn: "stock" } } } },
    "stock",
  ],
  ["on Home of a site without a shop", { ...office, roles: { packer } }, null],
] as const)("starts a packer %s", async (_where, site, opensOn) => {
  await openSite(site);
  const tom = await openAsColleague(await openAsOwner(), "Tom", "packer");
  expect((await tom.call("studio.open", {})).opensOn).toEqual(opensOn);
});

it("only replaces a list for staff who can open both the list and the custom page", async () => {
  const screen = { collection: "visits" };
  const replace = [{ screen, page: "plan" }];
  await openSite({ ...school, studio: { menu: [screen], replace } });
  const owner = await openAsOwner();
  expect(await owner.call("studio.open", {})).toMatchObject({ replace });
  const teacher = await openAsColleague(owner, "Tom", "teacher");
  expect(await teacher.call("studio.open", {})).toMatchObject({ menu: [], replace: [] });
  const helper = await openAsColleague(owner, "Hana", "helper");
  expect(await helper.call("studio.open", {})).toMatchObject({ menu: [screen], replace: [] });
});

it("drops the landing page and its group when a role loses access", async () => {
  const plan = { page: "plan" };
  const teacher = { opensOn: plan, menu: [{ group: "Teaching", items: [plan] }] };
  const site = { ...school, studio: { byRole: { teacher } } };
  await openSite(site);
  const owner = await openAsOwner();
  const tom = await openAsColleague(owner, "Tom", "teacher");
  expect((await tom.call("studio.open", {})).opensOn).toEqual(plan);
  await openSite({ ...site, roles: { teacher: { label: "Teacher", can: ["visits.read"] } } });
  expect(await tom.call("studio.open", {})).toMatchObject({ opensOn: null, menu: [], pages: [] });
});

it("checks access to both the page and its lists and refuses writes", async () => {
  await openSite(school);
  const owner = await openAsOwner("Olga");
  const visits = {
    collection: "visits",
    show: "all",
    search: null,
    cursor: null,
    where: {},
    orderBy: [],
  };
  await expect(owner.pageQuery("class", "records.list", visits)).resolves.toMatchObject({
    items: [],
  });
  await expect(
    owner.pageQuery("class", "records.create", {
      collection: "visits",
      id: crypto.randomUUID(),
      values: { family: "Ng" },
    }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  const teacher = await openAsColleague(owner, "Tom", "teacher");
  await expect(teacher.pageQuery("plan", "records.list", visits)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(
    teacher.pageQuery("class", "content.list", {
      ...visits,
      collection: "lessons",
      language: "en",
    }),
  ).rejects.toMatchObject({ code: "not_allowed" });
});

it("refuses a release whose menu names something that the release no longer has", async () => {
  await openSite(school);
  const deployer = await openDeployer("https://studio.example");
  const next = siteOf({ studio: { menu: studio.menu }, collections: { lessons } });
  const answer = await deployer.post("/deploy/prepare", JSON.stringify(next));
  expect(answer.status).toBe(422);
  const { refused } = await answer.json<{ refused: string }>();
  expect(refused).toContain("studio.menu");
  for (const missing of ["visits", "months", "class", "news", "people", "payments"])
    expect(refused).toContain(missing);
});
