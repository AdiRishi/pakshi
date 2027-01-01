import { NoProject, Refused } from "@repo/cloud-contract";
import { day } from "@repo/definition/time";
import { expect, it } from "vitest";

import { openPerson } from "../../src/people/list";
import { site } from "../../src/site";
import {
  account,
  before,
  grant,
  intercept,
  type Invited,
  invite,
  join,
  local,
  outside,
} from "../cloud";
import { draw } from "../draw";

const backup = crypto.randomUUID();
const earlier = new Date("2026-12-01T09:00Z");
const rewindTo = (to: Date) => ({ id: crypto.randomUUID(), to });

const shopBackup = async () => (await fetch(new URL("/backup", account))).text();

async function transfer({ ask, params }: Invited, interrupt = false) {
  const door = await ask((cloud) => cloud.data.openRestoreDoor({ params }));
  const response = await fetch(account, {
    method: "PUT",
    body: JSON.stringify({ ...door, interrupt }),
  });
  expect(response.status).toBe(interrupt ? 503 : 204);
}

async function bookings({ params }: Invited) {
  const response = await fetch(new URL(`?project=${params.project}`, account));
  return response.json();
}

const original = [
  { person: "p00001", night: 1 },
  { person: "p00002", night: 1 },
  { person: "p00003", night: 1 },
  { person: "p00004", night: 1 },
  { person: "p00005", night: 1 },
];

/** Writes into a project's database as `pakshi restore` does, with the key that it gets for that. */
async function fill({ ask, params }: Invited, ...statements: readonly string[]) {
  const { url, headers } = await ask((cloud) => cloud.data.openRestoreDoor({ params }));
  const response = await fetch(`${url}/deploy/database`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ batch: statements.map((sql) => ({ sql })) }),
  });
  return response.ok ? response.json() : response.status;
}

it("keeps import and sign-in links separate from backup and recovery", async () => {
  const zahra = await invite("zahra");
  const { params } = zahra;
  const yusuf = await join(zahra, "yusuf@example.com", "member", [
    "data.import",
    "accounts.signInLink",
  ]);
  await zahra.deploy("one");
  expect(await zahra.ask((cloud) => cloud.data.planBackup({ params }))).toMatchObject({
    release: 1,
    secrets: { site: [], runtime: [] },
  });
  const { url, headers } = await yusuf.ask((cloud) => cloud.data.openImportDoor({ params }));
  expect((await fetch(`${url}/deploy/backup`, { headers })).status).toBe(404);
  const payload = { email: "me@example.com" };
  expect((await yusuf.ask((cloud) => cloud.data.signInLink({ params, payload }))).url).toContain(
    "zahra-site",
  );
  const otherTasks = [
    yusuf.ask((cloud) => cloud.data.planBackup({ params })),
    // It opens the sign-ins and passwords of staff.
    yusuf.ask((cloud) => cloud.data.openBackupDoor({ params })),
    yusuf.ask((cloud) => cloud.data.openRestoreDoor({ params })),
    yusuf.ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(earlier) })),
  ];
  for (const call of otherTasks) await expect(call).rejects.toThrow(NoProject);
});

it("pauses restore access and waits for source confirmation before launch", async () => {
  const xenia = await invite("xenia");
  const { params, ask } = xenia;
  const source = xenia.saved(await xenia.upload("one"));
  await expect(fill(xenia, "SELECT 1")).rejects.toThrow("Run the restore again");

  const start = () =>
    ask((cloud) => cloud.data.startRestore({ params, payload: { ...source, backup } }));
  await start();
  await local.advance("0 minutes");
  expect(await xenia.status()).toMatchObject({ restoring: true, working: null, live: null });
  expect(await fill(xenia, "SELECT 1, 'two'")).toEqual([[[1, "two"]]]);

  await xenia.takeOffline();
  await expect(fill(xenia, "SELECT 1")).rejects.toThrow("are paused");
  await xenia.bringBack();
  expect(await fill(xenia, "SELECT 1")).toEqual([[[1]]]);
  expect(await xenia.page()).toBeNull();

  const finish = () =>
    ask((cloud) => cloud.data.finishRestore({ params, payload: { ...source, backup } }));
  const recover = intercept(({ url }) =>
    url.includes("/commit/") ? new Response("No answer") : undefined,
  );
  await expect(finish()).rejects.toThrow(/confirm.*source.*again/iu);
  await local.advance("0 minutes");
  expect(await xenia.status()).toMatchObject({ restoring: true, live: null });
  recover();
  await finish();
  await local.advance("0 minutes");
  expect(await xenia.status()).toMatchObject({ restoring: false, live: { release: 1 } });
  expect(await xenia.page()).toBe("one");
  await expect(start()).rejects.toThrow("never overwrites data");
  // With the key, somebody could change records and files that visitors see.
  await expect(fill(xenia, "DROP TABLE x")).rejects.toThrow("Nobody restores this project");
});

it("never puts a site online with half of a backup", async () => {
  const willa = await invite("willa");
  const backup = await shopBackup();
  const { params, ask } = willa;
  const source = willa.saved(await willa.upload("one"));
  const photo = async () => {
    const { url, headers } = await ask((cloud) => cloud.data.openBackupDoor({ params }));
    return fetch(`${url}/deploy/file?key=files%2Fa`, { headers });
  };
  const start = async (backup: string) => {
    await ask((cloud) => cloud.data.startRestore({ params, payload: { ...source, backup } }));
    await local.advance("0 minutes");
  };
  await start(backup);
  await transfer(willa, true);
  expect((await photo()).status).toBe(410);
  expect(await bookings(willa)).toEqual(original);
  expect(await willa.page()).toBeNull();
  // A newer backup is refused, because some of the first one is there.
  await start(crypto.randomUUID());
  expect(await willa.status()).toMatchObject({
    refused: { reason: expect.stringContaining("another backup") },
  });

  await willa.deploy("two");
  expect(await willa.page()).toBeNull();
  expect(await willa.status()).toMatchObject({
    live: null,
    refused: { reason: expect.stringContaining("Run `npx pakshi restore` again") },
  });

  await start(backup);
  await transfer(willa);
  await ask((cloud) => cloud.data.finishRestore({ params, payload: { ...source, backup } }));
  await local.advance("0 minutes");
  expect(await willa.page()).toBe("one");
  const restored = await photo();
  expect(restored.status).toBe(200);
  expect(await restored.text()).toBe("photo");
  expect(await bookings(willa)).toEqual(original);
});

it("keeps a filled project private if the restore stopped before authorizing launch", async () => {
  const owner = await invite("teashop");
  const backup = await shopBackup();
  const { params, ask } = owner;
  const source = owner.saved(await owner.upload("one"));
  const start = () =>
    ask((cloud) => cloud.data.startRestore({ params, payload: { ...source, backup } }));
  await start();
  await local.advance("0 minutes");
  await transfer(owner);
  expect(await bookings(owner)).toEqual(original);

  const finish = () =>
    ask((cloud) => cloud.data.finishRestore({ params, payload: { ...source, backup } }));
  await owner.deploy("two");
  expect(await owner.page()).toBeNull();

  await start();
  await local.advance("0 minutes");
  await finish();
  // Another deploy replaces the requested release before the project can put it online.
  await owner.deploy("two");
  expect(await owner.page()).toBeNull();

  await start();
  await local.advance("0 minutes");
  await finish();
  await local.advance("0 minutes");
  expect(await owner.page()).toBe("one");
  expect(await bookings(owner)).toEqual(original);
});

it("does not let an earlier finish request launch another restore or build", async () => {
  const owner = await invite("bakery");
  const { params, ask } = owner;
  const first = { ...owner.saved(await owner.upload("one")), backup };
  const next = { ...owner.saved(await owner.upload("two")), backup: crypto.randomUUID() };
  const start = (payload: typeof first) =>
    ask((cloud) => cloud.data.startRestore({ params, payload }));
  const finish = (payload: typeof first) =>
    ask((cloud) => cloud.data.finishRestore({ params, payload }));
  await start(first);
  await local.advance("0 minutes");
  await start(next);
  await local.advance("0 minutes");

  await expect(finish({ ...next, backup: first.backup })).rejects.toThrow(Refused);
  await expect(finish({ ...next, build: first.build })).rejects.toThrow(Refused);
  await expect(finish({ ...next, commit: first.commit })).rejects.toThrow(Refused);
  await local.advance("0 minutes");
  expect(await owner.page()).toBeNull();
  expect(await owner.status()).toMatchObject({ restoring: true });

  await finish(next);
  await local.advance("0 minutes");
  await finish(next);
  await local.advance("0 minutes");
  expect(await owner.page()).toBe("two");
  expect(await owner.status()).toMatchObject({ live: { release: 1 }, restoring: false });
});

it("lets a deployment take the place of a restore of which no data came", async () => {
  const yara = await invite("yara");
  const { params, ask } = yara;
  const source = yara.saved(await yara.upload("one"));
  await ask((cloud) => cloud.data.startRestore({ params, payload: { ...source, backup } }));
  await local.advance("0 minutes");
  expect((await yara.status()).notices).toMatchObject([{ command: "npx pakshi restore <folder>" }]);
  await yara.deploy("two");
  expect(await yara.page()).toBe("two");
  expect(await yara.status()).toMatchObject({ restoring: false, notices: [] });
});

it("asks for a missing secret before a restore, and never deploys without the data", async () => {
  const tessa = await invite("tessa");
  const { params, ask } = tessa;
  const source = tessa.saved(await tessa.upload("shop"));
  const start = () =>
    ask((cloud) => cloud.data.startRestore({ params, payload: { ...source, backup } }));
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

  const later = [{ person: "a1", night: 3 }, ...original, { person: "z1", night: 2 }];
  expect(await bookings(sven)).toEqual(later);
  await rewind(earlier);
  await local.advance("0 minutes");
  expect(await bookings(sven)).toEqual(original);
  const { rewind: done, live } = await sven.status();
  expect(done).toMatchObject({ to: earlier, undo: expect.any(Date), problem: null });
  expect(live?.release).toBe(1);
  expect.assert(done?.undo);
  await rewind(done.undo);
  await local.advance("0 minutes");
  expect((await sven.status()).rewind).toMatchObject({ to: done.undo, problem: null });
  expect(await bookings(sven)).toEqual(later);
});

it("keeps the way back to the earlier records on the site's page for 30 days", async () => {
  const nora = await invite("nora");
  const { params, ask, visitor } = nora;
  await nora.deploy("one");
  await outside({ history: earlier });
  await ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(earlier) }));
  await local.advance("0 minutes");
  const { rewind } = await nora.status();
  expect.assert(rewind);
  const buttonsAfter = async (days: number) => {
    const at = new Date(Date.now() - days * day);
    await visitor.run(() =>
      site.system.data.rewinds.update(rewind.id, { askedAt: at, startedAt: at, doneAt: at }),
    );
    const read = async (page: string) =>
      (await draw(visitor, `/sites/${params.project}${page}`)).buttons;
    return { overview: await read(""), records: await read("/records") };
  };
  const first = await buttonsAfter(0);
  expect(first.overview).toContain("Undo");
  expect(first.records).toContain("Undo");
  const second = await buttonsAfter(2);
  expect(second.overview).not.toContain("Undo");
  expect(second.records).toContain("Undo");
  expect((await buttonsAfter(31)).records).not.toContain("Undo");
});

it("keeps the way back when a later request ends before it begins", async () => {
  const lena = await invite("lena");
  const { params, ask } = lena;
  await lena.deploy("one");
  await outside({ history: earlier });
  const rewind = (to: Date) => ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(to) }));
  await rewind(earlier);
  await local.advance("0 minutes");
  const { rewind: done } = await lena.status();
  expect.assert(done?.undo);

  const helper = await join(lena, "helper@example.com", "member");
  const revoke = await grant(lena, helper.id, "data.rewind");
  before("/deploy/database/moment", () => lena.takeOffline());
  await helper.ask((cloud) =>
    cloud.data.rewind({ params, payload: rewindTo(new Date("2026-12-02T09:00Z")) }),
  );
  await revoke();
  await lena.bringBack();
  await local.advance("1 minute");
  // The command takes `undo` of a request for its success, so the cancelled one has none.
  const status = await lena.status();
  expect(status.rewind).toMatchObject({
    undo: null,
    problem: expect.stringContaining("lost access"),
  });
  const command = `npx pakshi rewind ${done.undo.toISOString()}`;
  expect(status.notices).toMatchObject([{ command: null }, { command }]);
  for (const page of ["", "/records"]) {
    const { text, buttons } = await draw(lena.visitor, `/sites/${params.project}${page}`);
    expect(text).toContain("lost access before it began");
    expect(buttons).toContain("Undo");
  }
  await rewind(done.undo);
  await local.advance("0 minutes");
  expect((await bookings(lena)).length).toBe(original.length + 2);
});

it("counts the days of an undo from the moment that the records went back", async () => {
  const mara = await invite("mara");
  const { params, ask, visitor } = mara;
  await mara.deploy("one");
  await outside({ history: earlier });
  await ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(earlier) }));
  await local.advance("0 minutes");
  const { rewind } = await mara.status();
  expect.assert(rewind);
  // Such as a request that waited until the site was online again.
  const askedAt = new Date(Date.now() - 40 * day);
  await visitor.run(() => site.system.data.rewinds.update(rewind.id, { askedAt }));
  expect((await mara.status()).rewind).toMatchObject({ undo: rewind.undo });
});

it("offers no older records after a later rewind that had begun and failed", async () => {
  const omar = await invite("omar");
  const { params, ask, visitor } = omar;
  await omar.deploy("one");
  await outside({ history: earlier });
  const rewind = (to: Date) => ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(to) }));
  await rewind(earlier);
  await local.advance("0 minutes");
  const recover = intercept(({ url }) =>
    url.endsWith("/deploy/prepare") ? new Response("It is broken.", { status: 500 }) : undefined,
  );
  await rewind(new Date("2026-12-02T09:00Z"));
  await local.advance("1 minute");
  recover();
  expect((await omar.status()).rewind).toMatchObject({ undo: null, problem: expect.any(String) });
  const { buttons } = await draw(visitor, `/sites/${params.project}/records`);
  expect(buttons).not.toContain("Undo");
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
  before("/deploy/database/moment", () => rewind(second));
  await expect(rewind(first)).rejects.toThrow("Somebody else takes the records");
  // A command asks again if the answer to the same call got lost.
  await rewind(second);
  await local.advance("0 minutes");
  expect((await thea.status()).rewind).toMatchObject({ id: second.id, undo: expect.any(Date) });
});

it("finishes an interrupted rewind only after the site comes back online", async () => {
  const rosa = await invite("rosa");
  await rosa.deploy("one");
  await outside({ history: earlier });
  const rewind = ({ ask, params }: typeof rosa) =>
    ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(earlier) }));

  // It is wanted, and right before it begins somebody takes the site offline.
  before("/deploy/database/moment", () => rosa.takeOffline());
  await rewind(rosa);
  await local.advance("3 minutes");
  expect(await rosa.page()).toBeNull();
  await expect(rewind(rosa)).rejects.toThrow("was taken offline");
  await rosa.bringBack();
  await local.advance("5 minutes");
  expect(await rosa.page()).toBe("one");
  expect(await rosa.status()).toMatchObject({
    working: null,
    rewind: { to: earlier, undo: expect.any(Date), problem: null },
  });
});

it("refuses rewind, backup and import while a project is marked for deletion", async () => {
  const quinn = await invite("quinn");
  await quinn.deploy("one");
  const { ask, params } = quinn;
  await ask((cloud) => cloud.deletion.start({ params }));
  await expect(
    ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(earlier) })),
  ).rejects.toThrow("is deleted");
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
  let isBusy = false;
  const recover = intercept(({ url }) => {
    if (url.endsWith("/deploy/prepare")) {
      isBusy = true;
      return new Response("It is broken.", { status: 500 });
    }
    return isBusy && url.endsWith("/deploy/database/go")
      ? new Response("It is broken.", { status: 500 })
      : undefined;
  });
  await ask((cloud) => cloud.data.rewind({ params, payload: rewindTo(earlier) }));
  await local.advance("0 minutes");
  expect(await pablo.status()).toMatchObject({
    working: expect.any(String),
    rewind: { doneAt: null },
    notices: [],
  });
  isBusy = false;
  await local.advance("1 minute");
  expect(await pablo.status()).toMatchObject({
    working: null,
    rewind: { to: earlier, undo: null, problem: expect.stringContaining("problem of its own") },
  });
  recover();
  await pablo.deploy("two");
  expect(await pablo.page()).toBe("two");
});

it("lists a granted nightly download among the copies an owner took, but not an erasure check", async () => {
  const owner = await invite("nia");
  await owner.deploy("one");
  const { params } = owner;
  const copies = async () =>
    (await owner.visitor.run(() => openPerson(owner.accountId))).known.filter(
      (one) => one.what === "data.exported",
    );
  await owner.ask((cloud) => cloud.data.openErasureDoor({ params }));
  expect(await copies()).toEqual([]);
  await owner.ask((cloud) => cloud.data.openBackupDoor({ params }));
  expect(await copies()).toMatchObject([{ project: params.project, state: "done" }]);
});
