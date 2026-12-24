import type { FormDefinition, UploadInput } from "@repo/forms-contract";
import { env } from "cloudflare:workers";
import { PDFDocument, PDFName } from "pdf-lib";
import { expect, it } from "vitest";

import { open, photo, rows, sendPhoto, storedFiles, type Site } from "../site.ts";

const input = {
  revision: 1,
  question: "photo",
  filename: "photo.png",
  type: "image/png",
  size: photo.length,
} as const satisfies UploadInput;
const definition: FormDefinition = {
  controls: ["file"],
  required: {},
  initialQuestions: [
    { id: "photo", label: "Photo", control: "file", accept: ["image/png"], maxBytes: 100 },
    {
      id: "waiver",
      label: "Waiver",
      control: "file",
      accept: ["application/pdf", "image/png"],
      maxBytes: 8_388_608,
    },
  ],
};
const options = { definitions: { trip: definition } };

const send = (site: Site, body: Uint8Array<ArrayBuffer>, change = {}, guest?: string) =>
  site.upload(
    "trip",
    { ...input, size: body.length, ...change },
    new Request("https://example.org/attachment", { method: "POST", body }),
    guest,
  );

async function uploadPhoto(site: Site) {
  const result = await send(site, photo);
  if (result.status !== "uploaded") throw new Error(result.status);
  return result.id;
}
const submission = (id: string, idempotencyKey = "once") => ({
  revision: 1,
  idempotencyKey,
  answers: { photo: id },
});

it("shows staff each request with its own file only", async () => {
  const site = await open(options);
  const ada = await sendPhoto(site, "trip", "Café (1).png");
  const bob = await sendPhoto(site, "trip", "bob-medical.png");
  const { items } = await site.staff("inbox", {});
  expect(Object.fromEntries(items.map(({ receipt, answers }) => [receipt, answers]))).toEqual({
    [ada]: { photo: "Café (1).png" },
    [bob]: { photo: "bob-medical.png" },
  });
  const file = await site.download("attachment", { receipt: ada, question: "photo" });
  expect(Object.fromEntries(file.headers)).toMatchObject({
    "content-disposition": "attachment; filename*=UTF-8''Caf%C3%A9%20%281%29.png",
    "content-type": "application/octet-stream",
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });
  expect(await file.bytes()).toEqual(photo);
  expect((await site.download("attachment", { receipt: ada, question: "waiver" })).status).toBe(
    404,
  );
});

it("stores no file that its question does not accept or that is not what it claims", async () => {
  const site = await open(options);
  const text = new TextEncoder().encode("<svg/>");
  for (const refused of [
    send(site, photo, { filename: "waiver.pdf", type: "application/pdf" }),
    send(site, new Uint8Array(101)),
    send(site, photo, { size: photo.length - 1 }),
    send(site, text),
    send(site, photo.slice(0, -1)),
  ])
    expect(await refused).toMatchObject({ status: "invalid" });
  expect(await storedFiles()).toEqual([]);
});

it("accepts an ordinary PDF but none that runs a script or opens an address", async () => {
  const site = await open(options);
  const document = await PDFDocument.create();
  document.addPage();
  const ordinary = await document.save();
  const action = PDFName.of("OpenAction");
  document.catalog.set(action, document.context.obj({ S: "URI", URI: "external" }));
  const remote = await document.save();
  document.catalog.delete(action);
  document.addJavaScript("test", "app.alert('Hello')");
  const script = await document.save();
  const waiver = { question: "waiver", type: "application/pdf", filename: "form.pdf" };
  const status = async (bytes: Uint8Array) =>
    (await send(site, new Uint8Array(bytes), waiver)).status;
  expect(await status(ordinary)).toBe("uploaded");
  expect(await status(remote)).toBe("invalid");
  expect(await status(script)).toBe("invalid");
});

it("lets only the visitor who uploaded a file send it, and only once", async () => {
  const site = await open(options);
  const id = await uploadPhoto(site);
  const refused = { status: "invalid", errors: { photo: "file" } };
  expect(await site.submit("trip", submission(id), await site.issueGuest())).toEqual(refused);
  expect(await site.submit("trip", submission(id))).toMatchObject({ status: "accepted" });
  expect(await site.submit("trip", submission(id, "again"))).toEqual(refused);
});

it("deletes only files that no submission claimed in time", async () => {
  const site = await open(options);
  const id = await uploadPhoto(site);
  await uploadPhoto(site);
  const receipt = await site.accept("trip", submission(id));
  await env.DB.prepare("UPDATE forms_uploads SET expires_at = 0").run();
  await site.passTime();
  expect(await storedFiles()).toEqual(["forms/" + id]);
  expect((await site.download("attachment", { receipt, question: "photo" })).status).toBe(200);
});

it("limits what a guest may stage and makes room when files are claimed", async () => {
  const site = await open(options);
  const results = await Promise.all(Array.from({ length: 9 }, () => send(site, photo)));
  const uploaded = results.filter((result) => result.status === "uploaded");
  expect(uploaded).toHaveLength(8);
  expect(results).toContainEqual({ status: "limited" });
  expect(await send(site, photo, {}, await site.issueGuest())).toMatchObject({
    status: "uploaded",
  });
  await site.accept("trip", submission(uploaded[0]?.id ?? ""));
  expect(await send(site, photo)).toMatchObject({ status: "uploaded" });
});

it("tells a backup which files its requests need, and leaves out abandoned uploads", async () => {
  const site = await open(options);
  await uploadPhoto(site);
  const id = await uploadPhoto(site);
  await site.accept("trip", submission(id));
  const [saved] = await rows("SELECT query FROM runtime_files WHERE module = 'forms'");
  expect(await rows(String(saved?.query))).toEqual([{ id }]);
});
