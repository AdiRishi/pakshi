import { copyNight, nights } from "@repo/definition/hosting";
import type { HostedStorage } from "@repo/module/usage";
import { env } from "cloudflare:workers";
import { afterEach, expect, it } from "vitest";

import { sendBackup } from "../../src/backup/workflow.ts";
import { openDeployer } from "../integration/deployer.ts";
import { openAsOwner, openSite, siteOf } from "../support/studio.ts";
import { restart, site } from "../support/usage.ts";

const accepts = { image: false, types: null, maxMb: null };
const start = { name: "song.mp3", type: "audio/mpeg", bytes: 4, modified: 1, accepts };
const song = new File(["song"], start.name, { type: start.type });

async function hosted() {
  const pending = new Map<string, number>();
  const stored = new Map<string, number>();
  let available = true;
  let ready = false;
  const meter: HostedStorage = {
    async reserve(id, bytes) {
      if (!available) throw new Error("Host offline");
      if (!ready) return "inventory";
      if (pending.has(id)) return "conflict";
      if (pending.size || stored.size || bytes > 4) return "full";
      pending.set(id, bytes);
      return "reserved";
    },
    async retain(id, bytes) {
      pending.delete(id);
      stored.set(id, bytes);
    },
    async release(ids) {
      for (const id of ids) {
        pending.delete(id);
        stored.delete(id);
      }
    },
    async revision() {
      return 0;
    },
    async reconcile({ files, through }) {
      for (const { id, bytes } of files) stored.set(id, bytes);
      ready = through === null;
      return 0;
    },
    async observe() {},
  };
  Object.assign(env, { VERSION: { id: "hosted" }, DEPLOYERS: env.FILES, HOSTED_STORAGE: meter });
  await openSite(siteOf({}));
  const staff = await openAsOwner();
  return {
    pending,
    stored,
    staff,
    disconnect: () => {
      available = false;
    },
  };
}

afterEach(() => {
  for (const key of ["VERSION", "DEPLOYERS", "HOSTED_STORAGE"]) Reflect.deleteProperty(env, key);
});

it("keeps one reservation through interrupted parts, restart and replay while other uploads wait", async () => {
  const { pending, stored, staff } = await hosted();
  const { id } = await staff.call("files.start_upload", start);
  expect(pending.get(id)).toBe(4);
  await expect(staff.upload(song, { accepts })).rejects.toMatchObject({ code: "condition" });
  const put = async (body: Blob) =>
    (await staff.send("/staff/uploads/" + id + "/1", { method: "PUT", body })).json();
  expect(await put(song.slice(0, 2))).toMatchObject({ refused: { code: "condition" } });
  expect(await put(song)).toEqual({ ok: null });
  await restart(site());
  expect(await staff.call("files.start_upload", start)).toMatchObject({ id, arrived: [1] });
  const file = await staff.call("files.finish_upload", { id });
  expect(await staff.call("files.finish_upload", { id })).toMatchObject({ id });
  expect([...stored]).toEqual([[id, 4]]);
  expect(pending.size).toBe(0);
  expect(await (await staff.get(file.url)).text()).toBe("song");
  await copyNight((_, action) => sendBackup(env, { day: "2027-01-01", id: "test" }, action));
  expect(await env.FILES.head(nights + "2027-01-01.json")).not.toBeNull();
});

it("releases an aborted upload for another file and keeps reads open during a host outage", async () => {
  const { pending, staff, stored, disconnect } = await hosted();
  const { id } = await staff.call("files.start_upload", start);
  await staff.call("files.cancel_upload", { id });
  expect(pending.size).toBe(0);
  const file = await staff.upload(song, { accepts });
  expect([...stored]).toEqual([[file.id, 4]]);
  disconnect();
  await expect(staff.call("files.start_upload", start)).rejects.toMatchObject({
    code: "condition",
  });
  expect(await (await staff.get(file.url)).text()).toBe("song");
});

it("reserves new originals at the restore destination and leaves independent documents writable", async () => {
  const { stored } = await hosted();
  const deployer = await openDeployer();
  const hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", await song.arrayBuffer()),
  ).toHex();
  const write = (key: string) =>
    deployer.put("/deploy/file?key=" + key + "&sha256=" + hash, "song");
  const first = await write("files/first");
  expect(first.status).toBe(200);
  expect((await write("files/first")).status).toBe(200);
  expect((await write("files/second")).status).toBe(422);
  expect((await write("invoices/receipt")).status).toBe(200);
  expect([...stored]).toEqual([["first", 4]]);
});

it("counts older originals before admitting the first upload but excludes their variants", async () => {
  await env.FILES.put("files/earlier", "rain");
  await env.FILES.put("files/earlier/320", "variant");
  const { staff, stored } = await hosted();
  await expect(staff.call("files.start_upload", start)).rejects.toMatchObject({
    code: "condition",
  });
  expect([...stored]).toEqual([["earlier", 4]]);
});
