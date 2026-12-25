import { AdminNeeded } from "@repo/cloud-contract";
import { expect, it, onTestFinished, vi } from "vitest";

import { site } from "../src/site";
import { deleteProject } from "../src/wanted";
import { before, invite, local, outside } from "./cloud";

it("lets a developer copy and fill a project, but not replace its records", async () => {
  const [zahra, yusuf] = [await invite("zahra"), await invite("yusuf")];
  const { params, organizationId } = zahra;
  await yusuf.visitor.run(() =>
    site.data.memberships.create({ accountId: yusuf.accountId, organizationId, role: "developer" }),
  );
  await zahra.deploy("one");
  expect(await yusuf.ask((cloud) => cloud.data.planBackup({ params }))).toMatchObject({
    release: 1,
    secrets: { site: [], runtime: [] },
  });
  const { headers } = await yusuf.ask((cloud) => cloud.data.openImport({ params }));
  // It opens nothing else, and least of all Studio.
  expect(headers["Authorization"]).toMatch(/^Bearer import\./u);
  const payload = { email: "me@example.com" };
  expect((await yusuf.ask((cloud) => cloud.data.signInLink({ params, payload }))).url).toContain(
    "zahra-site",
  );
  await expect(
    yusuf.ask((cloud) =>
      cloud.data.rewind({ params, payload: { to: new Date("2026-12-01T00:00Z") } }),
    ),
  ).rejects.toThrow(AdminNeeded);
  await expect(
    yusuf.ask((cloud) => cloud.data.fillDatabase({ params, payload: { statements: [] } })),
  ).rejects.toThrow(AdminNeeded);
});

it("keeps a project offline until all data of a backup is there", async () => {
  const xenia = await invite("xenia");
  const { params, ask } = xenia;
  const build = await xenia.upload("one");
  const fill = (sql: string) =>
    ask((cloud) => cloud.data.fillDatabase({ params, payload: { statements: [{ sql }] } }));
  await expect(fill("SELECT 1")).rejects.toThrow("Run the restore again");

  const start = () =>
    ask((cloud) => cloud.data.startRestore({ params, payload: { build, backup: "b1" } }));
  await start();
  await local.advance("0 minutes");
  expect(await xenia.status()).toMatchObject({ restoring: true, working: null, live: null });
  expect(await fill("SELECT 1, 'two'")).toEqual([[[1, "two"]]]);
  const { headers } = await ask((cloud) => cloud.data.openRestore({ params }));
  expect(headers["Pakshi-Candidate"]).toBe("1");
  await expect(xenia.deploy("two")).rejects.toThrow("restore of xenia-site hasn't finished");

  await local.press("projects", "suspend", xenia.projectId);
  await expect(fill("SELECT 1")).rejects.toThrow("suspended");
  await local.press("projects", "bring-back", xenia.projectId);
  expect(await fill("SELECT 1")).toEqual([[[1]]]);
  expect(await xenia.page()).toBeNull();

  await ask((cloud) => cloud.data.finishRestore({ params }));
  await local.advance("0 minutes");
  expect(await xenia.status()).toMatchObject({ restoring: false, live: { release: 1 } });
  expect(await xenia.page()).toBe("one");
  await expect(fill("DROP TABLE x")).rejects.toThrow("Run the restore again");
  await expect(start()).rejects.toThrow("never overwrites data");
});

it("tells the operator what Cloudflare has without a record", async () => {
  const [wanda, vikram] = [await invite("wanda"), await invite("vikram")];
  await wanda.deploy("one");
  await vikram.deploy("one");
  // As after a restore from a backup in which this one wasn't.
  await wanda.visitor.run(() =>
    site.data.projects.update(wanda.projectId, { name: "another-name", suspended: true }),
  );
  const rows = await local.report("cloudflare");
  const ofWanda = rows.filter(({ project }) => project === wanda.projectId);
  expect(ofWanda).toEqual([
    {
      what: "No project has it",
      things: expect.stringMatching(/site wanda-site, .*clock wanda-site/u),
      project: wanda.projectId,
    },
  ]);
  expect(rows.some(({ project }) => project === "vikram-site")).toBe(false);
});

it("deletes nothing after a restore of this site, if a project was brought back since", async () => {
  const umar = await invite("umar");
  await umar.deploy("one");
  await umar.deploy("two");
  // As the record was when somebody had just deleted the project, before the second deployment.
  await umar.visitor.run(async () => {
    const { items } = await site.data.builds.list({
      where: { projectId: umar.projectId, release: 1 },
    });
    const buildId = items[0]?.id ?? "";
    await site.data.projects.update(umar.projectId, {
      dataGoesAt: new Date(site.now().getTime() - 60_000),
      wantedBuildId: buildId,
      liveBuildId: buildId,
    });
  });
  await local.advance("61 minutes");
  expect(await umar.page()).toBe("two");
  const readProject = () => umar.visitor.run(() => site.data.projects.get(umar.projectId));
  expect(await readProject()).toMatchObject({
    trouble: expect.stringContaining("still get"),
    run: null,
  });

  await local.press("projects", "take-over", umar.projectId);
  await local.press("projects", "keep", umar.projectId);
  expect(await umar.page()).toBe("two");
  expect(await umar.status()).toMatchObject({
    dataGoesAt: null,
    live: { release: 2 },
    working: null,
  });
});

it("asks for a missing secret before a restore, and never deploys without the data", async () => {
  const tessa = await invite("tessa");
  const { params, ask } = tessa;
  const build = await tessa.upload("shop");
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
  expect(await tessa.status()).toMatchObject({ live: null, working: null, refused: null });
  expect(await start()).toEqual({ site: ["WEATHER_KEY"], runtime: [] });
});

const earlier = new Date("2026-12-01T09:00Z");

it("takes the records back, and again to those from before", async () => {
  const sven = await invite("sven");
  const { params, ask } = sven;
  const rewind = (to: Date) => ask((cloud) => cloud.data.rewind({ params, payload: { to } }));
  await expect(rewind(earlier)).rejects.toThrow("isn't online yet");
  await sven.deploy("one");
  await expect(rewind(new Date("2100-01-01"))).rejects.toThrow("isn't in the past");
  await outside({ history: earlier });

  await rewind(earlier);
  await local.advance("0 minutes");
  const { rewind: done, live } = await sven.status();
  expect(done).toEqual({ to: earlier, undo: expect.any(Date), problem: null });
  expect(live?.release).toBe(1);
  await rewind(done?.undo ?? earlier);
  await local.advance("0 minutes");
  expect((await sven.status()).rewind).toMatchObject({ to: done?.undo, problem: null });
});

it("leaves the data of a project alone while it is deleted or suspended", async () => {
  const [rosa, quinn] = [await invite("rosa"), await invite("quinn")];
  await rosa.deploy("one");
  await quinn.deploy("one");
  await outside({ history: earlier });
  const rewind = ({ ask, params }: typeof rosa) =>
    ask((cloud) => cloud.data.rewind({ params, payload: { to: earlier } }));

  // It is wanted, and right before it begins somebody takes the site offline.
  before("/time_travel/", () => local.press("projects", "suspend", rosa.projectId).then(() => {}));
  await rewind(rosa).catch(() => {});
  await local.advance("3 minutes");
  expect(await rosa.page()).toBeNull();
  await expect(rewind(rosa)).rejects.toThrow("suspended");
  await local.press("projects", "bring-back", rosa.projectId);
  await local.advance("5 minutes");
  expect(await rosa.page()).toBe("one");
  expect(await rosa.status()).toMatchObject({
    working: null,
    rewind: { to: earlier, undo: expect.any(Date), problem: null },
  });

  const { visitor, projectId: id, organizationId, accountId } = quinn;
  await visitor.run(() => deleteProject({ id, name: "quinn-site", organizationId }, accountId));
  await expect(rewind(quinn)).rejects.toThrow("is deleted");
  await expect(
    quinn.ask((cloud) => cloud.data.planBackup({ params: quinn.params })),
  ).rejects.toThrow("is deleted");
  await expect(
    quinn.ask((cloud) => cloud.data.openImport({ params: quinn.params })),
  ).rejects.toThrow("is deleted");
});

it("ends a rewind that fails, and says so", async () => {
  const pablo = await invite("pablo");
  const { params, ask } = pablo;
  await pablo.deploy("one");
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
  expect(await pablo.status()).toMatchObject({
    working: null,
    rewind: { to: earlier, undo: null, problem: expect.stringContaining("problem of its own") },
  });
  vi.stubGlobal("fetch", works);
  await pablo.deploy("two");
  expect(await pablo.page()).toBe("two");
});
