import { expect, it } from "vitest";

import { open } from "../site.ts";

const xray = { type: "media", accept: ["application/pdf"], private: true } as const;
const collections = {
  patients: {
    label: "Patients",
    fields: { name: { type: "text" }, scans: { type: "group", fields: { chest: xray } }, xray },
  },
} as const;

it("keeps a private file for as long as a record points at it", async () => {
  const site = await open(collections, { library: true });
  const file = await site.upload("scan.pdf", "application/pdf", true);
  const id = crypto.randomUUID();
  const values = { name: "Ada", scans: { chest: file.id } };
  await site.save({ type: "create", collection: "patients", id, values });
  const remove = () => site.files("delete", { id: file.id, version: file.version });
  expect(await remove()).toEqual({
    status: "used",
    by: [
      {
        label: "Patients",
        title: "Ada",
        open: `/pages/data/patients?where=${encodeURIComponent(`{"id":{"is":"${id}"}}`)}`,
      },
    ],
  });
  await site.save({ type: "delete", collection: "patients", id });
  expect(await remove()).toEqual({ status: "deleted" });
});

it("keeps the file of a field that a rollback hides", async () => {
  const full = await open(collections, { library: true });
  const file = await full.upload("scan.pdf", "application/pdf", true);
  const id = crypto.randomUUID();
  const values = { name: "Ada", xray: file.id };
  await full.save({ type: "create", collection: "patients", id, values });
  const fields = { name: { type: "text" } } as const;
  const earlier = await open({ patients: { fields } }, { library: true, hides: true });
  expect(await earlier.files("delete", { id: file.id, version: file.version })).toMatchObject({
    status: "used",
    by: [{ label: "Patients", title: "Ada" }],
  });
});

it("refuses a file that is gone, public or of another type, and saves nothing", async () => {
  const site = await open(collections, { library: true });
  const audio = await site.upload("note.mp3", "audio/mpeg", true);
  const menu = await site.upload("menu.pdf", "application/pdf", false);
  for (const file of [audio.id, menu.id, crypto.randomUUID()]) {
    const id = crypto.randomUUID();
    const values = { name: "Ada", xray: file };
    expect(await site.commit({ type: "create", collection: "patients", id, values })).toMatchObject(
      { status: "invalid", errors: { xray: "media" } },
    );
    expect(await site.invoke("get", { collection: "patients", id })).toBeNull();
  }
});

it("stops a release whose records would hold a public file", async () => {
  const fields = { xray: { type: "media" } } as const;
  await expect(open({ patients: { fields } }, { library: true })).rejects.toThrow(
    "patients.xray needs private: true",
  );
});
