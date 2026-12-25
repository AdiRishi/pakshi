import { AdminNeeded } from "@repo/cloud-contract";
import { expect, it, onTestFinished, vi } from "vitest";

import { site } from "../src/site";
import { deleteProject } from "../src/wanted";
import { before, invite, local, outside } from "./cloud";

it("lets a developer copy and fill a project, but not replace its records", async () => {
  const [hana, ivan] = [await invite("hana"), await invite("ivan")];
  const { params, organizationId } = hana;
  await ivan.visitor.run(() =>
    site.data.memberships.create({ accountId: ivan.accountId, organizationId, role: "developer" }),
  );
  await hana.deploy("one");
  expect(await ivan.ask((cloud) => cloud.data.planBackup({ params }))).toMatchObject({
    release: 1,
    secrets: { site: [], runtime: [] },
  });
  const { headers } = await ivan.ask((cloud) => cloud.data.openImport({ params }));
  // It opens nothing else, and least of all Studio.
  expect(headers["Authorization"]).toMatch(/^Bearer import\./u);
  const payload = { email: "me@example.com" };
  expect((await ivan.ask((cloud) => cloud.data.signInLink({ params, payload }))).url).toContain(
    "hana-site",
  );
  await expect(
    ivan.ask((cloud) =>
      cloud.data.rewind({ params, payload: { to: new Date("2026-12-01T00:00Z") } }),
    ),
  ).rejects.toThrow(AdminNeeded);
  await expect(
    ivan.ask((cloud) => cloud.data.fillDatabase({ params, payload: { statements: [] } })),
  ).rejects.toThrow(AdminNeeded);
});

it("keeps a project offline until all data of a backup is there", async () => {
  const kim = await invite("kim");
  const { params, ask } = kim;
  const build = await kim.upload("one");
  const fill = (sql: string) =>
    ask((cloud) => cloud.data.fillDatabase({ params, payload: { statements: [{ sql }] } }));
  await expect(fill("SELECT 1")).rejects.toThrow("Run the restore again");

  const start = () =>
    ask((cloud) => cloud.data.startRestore({ params, payload: { build, backup: "b1" } }));
  await start();
  await local.advance("0 minutes");
  expect(await kim.status()).toMatchObject({ restoring: true, working: null, live: null });
  expect(await fill("SELECT 1, 'two'")).toEqual([[[1, "two"]]]);
  const { headers } = await ask((cloud) => cloud.data.openRestore({ params }));
  expect(headers["Pakshi-Candidate"]).toBe("1");
  await expect(kim.deploy("two")).rejects.toThrow("restore of kim-site hasn't finished");

  await local.press("projects", "suspend", kim.projectId);
  await expect(fill("SELECT 1")).rejects.toThrow("suspended");
  await local.press("projects", "bring-back", kim.projectId);
  expect(await fill("SELECT 1")).toEqual([[[1]]]);
  expect(await kim.page()).toBeNull();

  await ask((cloud) => cloud.data.finishRestore({ params }));
  await local.advance("0 minutes");
  expect(await kim.status()).toMatchObject({ restoring: false, live: { release: 1 } });
  expect(await kim.page()).toBe("one");
  await expect(fill("DROP TABLE x")).rejects.toThrow("Run the restore again");
  await expect(start()).rejects.toThrow("never overwrites data");
});

it("tells the operator what Cloudflare has without a record", async () => {
  const [olga, piet] = [await invite("olga"), await invite("piet")];
  await olga.deploy("one");
  await piet.deploy("one");
  // As after a restore from a backup in which this one wasn't.
  await olga.visitor.run(() =>
    site.data.projects.update(olga.projectId, { name: "another-name", suspended: true }),
  );
  const rows = await local.report("cloudflare");
  const ofOlga = rows.filter(({ project }) => project === olga.projectId);
  expect(ofOlga).toEqual([
    {
      what: "No project has it",
      things: expect.stringMatching(/site olga-site, .*clock olga-site/u),
      project: olga.projectId,
    },
  ]);
  expect(rows.some(({ project }) => project === "piet-site")).toBe(false);
});

it("deletes nothing after a restore of this site, if a project was brought back since", async () => {
  const quin = await invite("quin");
  await quin.deploy("one");
  await quin.deploy("two");
  // As the record was when somebody had just deleted the project, before the second deployment.
  await quin.visitor.run(async () => {
    const { items } = await site.data.builds.list({
      where: { projectId: quin.projectId, release: 1 },
    });
    const buildId = items[0]?.id ?? "";
    await site.data.projects.update(quin.projectId, {
      dataGoesAt: new Date(site.now().getTime() - 60_000),
      wantedBuildId: buildId,
      liveBuildId: buildId,
    });
  });
  await local.advance("61 minutes");
  expect(await quin.page()).toBe("two");
  const readProject = () => quin.visitor.run(() => site.data.projects.get(quin.projectId));
  expect(await readProject()).toMatchObject({
    trouble: expect.stringContaining("still get"),
    run: null,
  });

  await local.press("projects", "take-over", quin.projectId);
  await local.press("projects", "keep", quin.projectId);
  expect(await quin.page()).toBe("two");
  expect(await quin.status()).toMatchObject({
    dataGoesAt: null,
    live: { release: 2 },
    working: null,
  });
});

it("asks for a missing secret before a restore, and never deploys without the data", async () => {
  const lea = await invite("lea");
  const { params, ask } = lea;
  const build = await lea.upload("shop");
  const start = () =>
    ask((cloud) => cloud.data.startRestore({ params, payload: { build, backup: "b1" } }));
  await expect(start()).rejects.toThrow("needs WEATHER_KEY");
  await ask((cloud) =>
    cloud.secrets.set({
      params: { ...params, name: "WEATHER_KEY" },
      payload: { value: "sunny", reader: "site" },
    }),
  );
  await local.advance("0 minutes");
  expect(await lea.status()).toMatchObject({ live: null, working: null, refused: null });
  expect(await start()).toEqual({ site: ["WEATHER_KEY"], runtime: [] });
});

const earlier = new Date("2026-12-01T09:00Z");

it("takes the records back, and again to those from before", async () => {
  const max = await invite("max");
  const { params, ask } = max;
  const rewind = (to: Date) => ask((cloud) => cloud.data.rewind({ params, payload: { to } }));
  await expect(rewind(earlier)).rejects.toThrow("isn't online yet");
  await max.deploy("one");
  await expect(rewind(new Date("2100-01-01"))).rejects.toThrow("isn't in the past");
  await outside({ history: earlier });

  await rewind(earlier);
  await local.advance("0 minutes");
  const { rewind: done, live } = await max.status();
  expect(done).toEqual({ to: earlier, undo: expect.any(Date), problem: null });
  expect(live?.release).toBe(1);
  await rewind(done?.undo ?? earlier);
  await local.advance("0 minutes");
  expect((await max.status()).rewind).toMatchObject({ to: done?.undo, problem: null });
});

it("leaves the data of a project alone while it is deleted or suspended", async () => {
  const [ned, oda] = [await invite("ned"), await invite("oda")];
  await ned.deploy("one");
  await oda.deploy("one");
  await outside({ history: earlier });
  const rewind = ({ ask, params }: typeof ned) =>
    ask((cloud) => cloud.data.rewind({ params, payload: { to: earlier } }));

  // It is wanted, and right before it begins somebody takes the site offline.
  before("/time_travel/", () => local.press("projects", "suspend", ned.projectId).then(() => {}));
  await rewind(ned).catch(() => {});
  await local.advance("3 minutes");
  expect(await ned.page()).toBeNull();
  await expect(rewind(ned)).rejects.toThrow("suspended");
  await local.press("projects", "bring-back", ned.projectId);
  await local.advance("5 minutes");
  expect(await ned.page()).toBe("one");
  expect(await ned.status()).toMatchObject({
    working: null,
    rewind: { to: earlier, undo: expect.any(Date), problem: null },
  });

  const { visitor, projectId: id, organizationId, accountId } = oda;
  await visitor.run(() => deleteProject({ id, name: "oda-site", organizationId }, accountId));
  await expect(rewind(oda)).rejects.toThrow("is deleted");
  await expect(oda.ask((cloud) => cloud.data.planBackup({ params: oda.params }))).rejects.toThrow(
    "is deleted",
  );
  await expect(oda.ask((cloud) => cloud.data.openImport({ params: oda.params }))).rejects.toThrow(
    "is deleted",
  );
});

it("ends a rewind that fails, and says so", async () => {
  const lars = await invite("lars");
  const { params, ask } = lars;
  await lars.deploy("one");
  await outside({ history: earlier });
  // The records are taken back by then, and don't fit the site.
  const works = globalThis.fetch;
  onTestFinished(() => void vi.stubGlobal("fetch", works));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
    new Request(input).url.endsWith("/deploy/prepare")
      ? new Response("It is broken.", { status: 500 })
      : works(input, init),
  );
  await ask((cloud) => cloud.data.rewind({ params, payload: { to: earlier } }));
  await local.advance("0 minutes");
  expect(await lars.status()).toMatchObject({
    working: null,
    rewind: { to: earlier, undo: null, problem: expect.stringContaining("problem of its own") },
  });
  vi.stubGlobal("fetch", works);
  await lars.deploy("two");
  expect(await lars.page()).toBe("two");
});
