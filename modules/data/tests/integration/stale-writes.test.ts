import { staffModule } from "@repo/staff/runtime";
import { expect, it, vi } from "vitest";

import { asked, business, listing, openDesk, withoutScope } from "../desk.ts";
import { collection, creating, openSite, siteOf, text } from "../site.ts";

const branches = collection("records", { name: text });
const notices = collection("records", { subject: text });
const branchId = { kind: "reference", to: "branches" } as const;
const requests = collection(
  "records",
  {
    subject: text,
    branchId,
    noticeId: { kind: "reference", to: "notices", optional: true, whenDeleted: "delete" },
  },
  { unique: [["subject"]] },
);
const ordinary = siteOf({ branches, requests, notices });
const restricted = siteOf({
  branches,
  notices,
  requests: { ...requests, staffScope: "branchId" },
});
const art = { collection: "requests", id: "art" };
const edit = { ...art, change: "update", if: null } as const;
const older = { ...business, release: 1 };

async function school() {
  const site = await openSite(ordinary, undefined, [staffModule]);
  await site.write([
    creating("branches", { name: "Sydney" }, "syd"),
    creating("branches", { name: "Perth" }, "per"),
    creating("notices", { subject: "Reminder" }, "reminder"),
    creating("requests", { subject: "Art", branchId: "syd", noticeId: "reminder" }, "art"),
  ]);
  await site.release(restricted);
  return site;
}

it("refuses a candidate upsert that writes the live storage key through a rename", async () => {
  const site = await school();
  const candidate = await site.prepareRelease(
    siteOf({
      branches,
      notices,
      requests: collection(
        "records",
        { subject: text, officeId: { ...branchId, renamedFrom: "branchId" } },
        { unique: [["subject"]] },
      ),
    }),
  );
  await expect(
    site.write(
      [
        {
          change: "upsert",
          collection: "requests",
          id: "new",
          key: { subject: "Art" },
          values: { officeId: "per" },
        },
      ],
      { ...business, release: candidate },
    ),
  ).rejects.toMatchObject({ code: "not_allowed" });
  expect(await site.get("requests", "art", {}, business)).toMatchObject({ branchId: "syd" });
});

it("rolls back a transfer in an older batch but accepts unrelated fields and collections", async () => {
  const site = await school();
  const extra = creating("notices", { subject: "New" }, "extra");
  await expect(
    site.write([extra, { ...edit, values: { branchId: "per" } }], older),
  ).rejects.toMatchObject({ code: "not_allowed" });
  expect(await site.get("notices", "extra")).toBeNull();
  await site.write([extra, { ...edit, values: { subject: "Music" } }], older);
  expect(await site.get("requests", "art", {}, business)).toMatchObject({
    subject: "Music",
    branchId: "syd",
  });
  expect(await site.get("notices", "extra")).toMatchObject({ subject: "New" });
});

it("stops changes to a directory an older release did not protect", async () => {
  const site = await school();
  await expect(site.create("branches", { name: "Melbourne" }, older)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(
    site.write(
      [{ change: "update", collection: "branches", id: "per", values: { name: "West" }, if: null }],
      older,
    ),
  ).rejects.toMatchObject({ code: "not_allowed" });
  expect(await site.get("branches", "per")).toMatchObject({ name: "Perth" });
});

it("stops a cascade only when it would delete a protected record", async () => {
  const site = await school();
  const remove = { change: "delete", collection: "notices", if: null, forever: true } as const;
  await expect(site.write([{ ...remove, id: "reminder" }], older)).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(await site.get("requests", "art", {}, business)).toMatchObject({ branchId: "syd" });
  await site.write([creating("notices", { subject: "Unrelated" }, "other")], older);
  await site.write([{ ...remove, id: "other" }], older);
  expect(await site.get("notices", "other")).toBeNull();
});

it("keeps independent writes compatible across a rename that retains the binding", async () => {
  const site = await school();
  const candidate = await site.prepareRelease(
    siteOf({
      branches,
      notices,
      requests: collection(
        "records",
        { subject: text, officeId: { ...branchId, renamedFrom: "branchId" } },
        { staffScope: "officeId" },
      ),
    }),
  );
  await site.write([{ ...edit, values: { officeId: "per" } }], { ...business, release: candidate });
  expect(await site.get("requests", "art", {}, business)).toMatchObject({ branchId: "per" });
});

async function firstRestriction() {
  const session = await openDesk(undefined, async () => desk.activate(next));
  const { desk, signInAs, definition } = session;
  await desk.release({
    ...withoutScope(definition),
    handlers: { ...definition.handlers, checks: ["requests"] },
  });
  const next = await desk.prepareRelease(definition);
  await signInAs("asha");
  return { ...session, activate: () => desk.activate(next) };
}

it("refuses a bulk edit that was still checking a record when its first restriction went live", async () => {
  const { ask, desk } = await firstRestriction();
  const id = crypto.randomUUID();
  const input = { collection: "requests", values: { seats: 9 } };
  expect(
    await ask("records.change", input, undefined, { id, selection: { list: asked, ids: ["art"] } }),
  ).toMatchObject({ ok: { left: 1 } });
  expect(await ask("records.change", input, undefined, { id, selection: null })).toHaveProperty(
    "refused",
  );
  expect(await desk.get("requests", "art", {}, business)).toMatchObject({ seats: 1 });
});

it("refuses to restore a deleted request after a restriction goes live during the site check", async () => {
  const { ask, desk } = await firstRestriction();
  await desk.delete("requests", "art");
  expect(await ask("records.bring_back", art)).toHaveProperty("refused");
  expect(await desk.get("requests", "art", {}, business)).toBeNull();
});

it.each(["records.list", "records.export"])(
  "discards %s when the first restriction goes live while reading the records",
  async (operation) => {
    const { ask, desk, activate } = await firstRestriction();
    await desk.rows("UPDATE records_requests SET rowid = 21000 WHERE id = 'drama'");
    const pause = vi.spyOn(scheduler, "wait").mockImplementationOnce(activate);
    try {
      const input = operation === "records.list" ? { ...listing, search: "dr" } : asked;
      expect(await ask(operation, input)).toMatchObject({ refused: { code: "condition" } });
    } finally {
      pause.mockRestore();
    }
    expect(await ask("records.list", listing)).toMatchObject({ refused: { code: "not_allowed" } });
  },
);

it("protects already deleted records from permanent erasure under an older release", async () => {
  const site = await school();
  const remove = { change: "delete", ...art, if: null } as const;
  await site.write([remove], business);
  await expect(site.write([{ ...remove, forever: true }], older)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await site.release(ordinary);
  expect(await site.staff("records.bring_back", art)).toMatchObject({ id: "art" });
});

it("refuses a previous release's staff action even when the nested write runs as the business", async () => {
  const site = await school();
  await expect(
    site.call(
      "data.write",
      { changes: [{ ...edit, values: { subject: "Changed" } }] },
      {
        ...older,
        pressedBy: {
          id: "ana",
          name: "Ana",
          press: "one",
          button: null,
          permissions: ["requests.edit"],
          hasAuthenticator: false,
          passedSecondStep: false,
        },
      },
    ),
  ).rejects.toMatchObject({ code: "not_allowed" });
  expect(await site.get("requests", "art", {}, business)).toMatchObject({ subject: "Art" });
});
