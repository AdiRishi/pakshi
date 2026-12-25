import { AdminNeeded } from "@repo/cloud-contract";
import { expect, it, onTestFinished, vi } from "vitest";

import { deleteProject } from "../src/projects/wanted";
import { site } from "../src/site";
import { before, invite, local, outside } from "./cloud";

const earlier = new Date("2026-12-01T09:00Z");
const rewindTo = (to: Date) => ({ id: crypto.randomUUID(), to });

it("lets a developer import into a project, and only an admin copy or replace its data", async () => {
  const [zahra, yusuf] = [await invite("zahra"), await invite("yusuf")];
  const { params, organizationId } = zahra;
  await yusuf.visitor.run(() =>
    site.data.memberships.create({ accountId: yusuf.accountId, organizationId, role: "developer" }),
  );
  await zahra.deploy("one");
  expect(await zahra.ask((cloud) => cloud.data.planBackup({ params }))).toMatchObject({
    release: 1,
    secrets: { site: [], runtime: [] },
  });
  const { headers } = await yusuf.ask((cloud) => cloud.data.openImportDoor({ params }));
  // It opens nothing else, and least of all Studio.
  expect(headers["Authorization"]).toMatch(/^Bearer import\./u);
  const payload = { email: "me@example.com" };
  expect((await yusuf.ask((cloud) => cloud.data.signInLink({ params, payload }))).url).toContain(
    "zahra-site",
  );
  const forAdmins = [
    yusuf.ask((cloud) => cloud.data.planBackup({ params })),
    yusuf.ask((cloud) => cloud.data.openBackupDoor({ params })),
    yusuf.ask((cloud) => cloud.data.listFiles({ params })),
    // It has the sign-ins and passwords of staff.
    yusuf.ask((cloud) => cloud.data.exportDatabase({ params })),
    yusuf.ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(earlier) })),
    yusuf.ask((cloud) => cloud.data.fillDatabase({ params, payload: { statements: [] } })),
  ];
  for (const call of forAdmins) await expect(call).rejects.toThrow(AdminNeeded);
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
  const { headers } = await ask((cloud) => cloud.data.openRestoreDoor({ params }));
  expect(headers["Pakshi-Candidate"]).toBe("1");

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
  // It could replace files that visitors see.
  await expect(ask((cloud) => cloud.data.openRestoreDoor({ params }))).rejects.toThrow(
    "Nobody restores this project",
  );
});

it("never puts a site online with half of a backup", async () => {
  const willa = await invite("willa");
  const { params, ask } = willa;
  const build = await willa.upload("one");
  const start = async (backup: string) => {
    await ask((cloud) => cloud.data.startRestore({ params, payload: { build, backup } }));
    await local.advance("0 minutes");
  };
  const fill = (...all: string[]) =>
    ask((cloud) =>
      cloud.data.fillDatabase({ params, payload: { statements: all.map((sql) => ({ sql })) } }),
    );
  await start("b1");
  await fill(
    "CREATE TABLE people (id TEXT)",
    "CREATE TABLE pakshi_restoring (id TEXT NOT NULL, step INTEGER NOT NULL)",
    "INSERT INTO pakshi_restoring VALUES ('b1', 1)",
  );
  // A newer backup is refused, because some of the first one is there.
  await start("b2");
  expect(await willa.status()).toMatchObject({
    refused: { reason: expect.stringContaining("another backup") },
  });

  await willa.deploy("two");
  expect(await willa.page()).toBeNull();
  expect(await willa.status()).toMatchObject({
    live: null,
    refused: { reason: expect.stringContaining("Run `npx pakshi restore` again") },
  });

  await start("b1");
  await fill("DROP TABLE pakshi_restoring");
  await ask((cloud) => cloud.data.finishRestore({ params }));
  await local.advance("0 minutes");
  expect(await willa.page()).toBe("one");
});

it("lets a deployment take the place of a restore of which no data came", async () => {
  const yara = await invite("yara");
  const { params, ask } = yara;
  const build = await yara.upload("one");
  await ask((cloud) => cloud.data.startRestore({ params, payload: { build, backup: "b1" } }));
  await local.advance("0 minutes");
  expect((await yara.status()).notices).toMatchObject([{ title: "A restore hasn't finished" }]);
  await yara.deploy("two");
  expect(await yara.page()).toBe("two");
  expect(await yara.status()).toMatchObject({ restoring: false, notices: [] });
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

it("takes the records back, and again to those from before", async () => {
  const sven = await invite("sven");
  const { params, ask } = sven;
  const rewind = (to: Date) => ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(to) }));
  await expect(rewind(earlier)).rejects.toThrow("isn't online yet");
  await sven.deploy("one");
  await expect(rewind(new Date("2100-01-01"))).rejects.toThrow("isn't in the past");
  await outside({ history: earlier });

  await rewind(earlier);
  await local.advance("0 minutes");
  const { rewind: done, live } = await sven.status();
  expect(done).toMatchObject({ to: earlier, undo: expect.any(Date), problem: null });
  expect(live?.release).toBe(1);
  await rewind(done?.undo ?? earlier);
  await local.advance("0 minutes");
  expect((await sven.status()).rewind).toMatchObject({ to: done?.undo, problem: null });
});

it("takes the records back once when two people want it at the same time", async () => {
  const thea = await invite("thea");
  const { params, ask } = thea;
  await thea.deploy("one");
  await outside({ history: earlier });
  const rewind = (payload: ReturnType<typeof rewindTo>) =>
    ask((cloud) => cloud.data.rewind({ params, payload }));
  const [first, second] = [rewindTo(earlier), rewindTo(new Date("2026-12-02T09:00Z"))];
  // The second one comes while the first still asks Cloudflare.
  before("/time_travel/bookmark", () => rewind(second));
  await expect(rewind(first)).rejects.toThrow("Somebody else takes the records");
  // A command asks again if the answer to the same call got lost.
  await rewind(second);
  await local.advance("0 minutes");
  expect((await thea.status()).rewind).toMatchObject({ id: second.id, undo: expect.any(Date) });
});

it("leaves the data of a project alone while it is deleted or suspended", async () => {
  const [rosa, quinn] = [await invite("rosa"), await invite("quinn")];
  await rosa.deploy("one");
  await quinn.deploy("one");
  await outside({ history: earlier });
  const rewind = ({ ask, params }: typeof rosa) =>
    ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(earlier) }));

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
    quinn.ask((cloud) => cloud.data.openImportDoor({ params: quinn.params })),
  ).rejects.toThrow("is deleted");
});

it("ends a rewind that fails only when today's records are back", async () => {
  const pablo = await invite("pablo");
  const { params, ask } = pablo;
  await pablo.deploy("one");
  await outside({ history: earlier });
  // The records are taken back by then, and don't fit the site.
  const works = globalThis.fetch;
  onTestFinished(() => void vi.stubGlobal("fetch", works));
  let isBusy = false;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const { url } = new Request(input);
    if (url.endsWith("/deploy/prepare")) {
      isBusy = true;
      return new Response("It is broken.", { status: 500 });
    }
    return isBusy && url.includes("/time_travel/restore")
      ? Response.json({ success: false, errors: [{ code: 971, message: "No" }] }, { status: 400 })
      : works(input, init);
  });
  await ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(earlier) }));
  await local.advance("0 minutes");
  expect(await pablo.status()).toMatchObject({
    working: expect.any(String),
    rewind: { doneAt: null },
    notices: [],
  });
  isBusy = false;
  await local.advance("1 minutes");
  expect(await pablo.status()).toMatchObject({
    working: null,
    rewind: { to: earlier, undo: null, problem: expect.stringContaining("problem of its own") },
  });
  vi.stubGlobal("fetch", works);
  await pablo.deploy("two");
  expect(await pablo.page()).toBe("two");
});
