import type { FormDefinition, UploadInput } from "@repo/forms-contract";
import { env } from "cloudflare:workers";
import { PDFDocument, PDFName } from "pdf-lib";
import { expect, it } from "vitest";

import { open, rows, sentEmail, type Site } from "../site.ts";

const photo = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
);
const metadata = {
  filename: "Café (1).png",
  type: "image/png",
  size: photo.length,
} as const;
const input = { revision: 1, question: "photo", ...metadata } satisfies UploadInput;
const definition: FormDefinition = {
  controls: ["file", "checkbox"],
  required: {},
  features: ["conditions"],
  initialQuestions: [
    { id: "photo", label: "Photo", control: "file", accept: ["image/png"], maxBytes: photo.length },
    { id: "bring", label: "Bringing a guest?", control: "checkbox" },
    {
      id: "waiver",
      label: "Waiver",
      control: "file",
      accept: ["application/pdf", "image/png"],
      maxBytes: 8_388_608,
      showWhen: { question: "bring", equals: true },
      required: true,
    },
  ],
};
const options = { definitions: { trip: definition, other: definition }, notify: "duty" };
const unlimited = { limiter: { limit: async () => ({ success: true }) } };

function request(body: BodyInit = photo) {
  return new Request("https://example.org/attachment", { method: "POST", body });
}

async function uploadPhoto(site: Site, question = "photo") {
  const result = await site.upload("trip", { ...input, question }, request());
  if (result.status !== "uploaded") throw new Error(result.status);
  return result.id;
}

function submission(id: string, idempotencyKey = "once") {
  return { revision: 1, idempotencyKey, answers: { photo: id } };
}

const stored = async () => (await env.FILES.list()).objects.map(({ key }) => key);
const expireAll = () => env.DB.prepare("UPDATE forms_uploads SET expires_at = 0").run();
const publish = (site: Site, form = "trip") => site.staff("publish", { form, version: 1 });

it("serves the original file only for its own receipt and question", async () => {
  const site = await open(options);
  const id = await uploadPhoto(site);
  const find = (receipt: string, question: string) =>
    site.download("attachment", { receipt, question });
  expect((await find(id, "photo")).status).toBe(404);
  const receipt = await site.accept("trip", submission(id));
  expect(await site.staff("open", { receipt })).toMatchObject({
    answers: { photo: metadata.filename },
    attachments: { photo: metadata },
  });
  expect((await site.staff("inbox", { q: metadata.filename })).items).toMatchObject([{ receipt }]);
  expect((await site.staff("inbox", { q: id })).items).toEqual([]);
  expect((await find(receipt, "waiver")).status).toBe(404);
  const response = await find(receipt, "photo");
  expect(Object.fromEntries(response.headers)).toMatchObject({
    "content-disposition": "attachment; filename*=UTF-8''Caf%C3%A9%20%281%29.png",
    "content-type": "application/octet-stream",
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });
  expect(await response.bytes()).toEqual(photo);
  expect(await stored()).toEqual(["forms/" + id]);
  expect(await (await site.download("export", { form: "trip" })).text()).toContain(
    `,"${metadata.filename}",`,
  );
});

it("checks the question, name, type and size without storing a refused file", async () => {
  const site = await open(options);
  expect(await site.upload("trip", input, request(), crypto.randomUUID())).toEqual({
    status: "forbidden",
  });
  expect(await site.upload("trip", { ...input, revision: 2 }, request())).toMatchObject({
    status: "changed",
  });
  for (const bad of [
    { ...input, question: "bring" },
    { ...input, question: "removed" },
    { ...input, size: photo.length + 1 },
    { ...input, size: 0 },
    { ...input, filename: "../photo.png" },
    { ...input, filename: "run.html" },
    { ...input, filename: "waiver.pdf", type: "application/pdf" },
  ] satisfies UploadInput[])
    expect(await site.upload("trip", bad, request())).toMatchObject({ status: "invalid" });
  expect(await stored()).toEqual([]);
});

it("rejects malformed, animated, disguised and wrongly sized images", async () => {
  const site = await open(options, unlimited);
  const animated = Uint8Array.fromBase64(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAACXBIWXMAAAABAAAAAQBPJcTWAAAACGFjVEz/////AAAAAWSX0BAAAAAaZmNUTAAAAAAAAAABAAAAAgAAAAAAAAAAAAEAAQAAR1e1SAAAABBJREFUeJxjZGBgYPnPwAAAAx0BBUQ3wYwAAAAaZmNUTAAAAAEAAAABAAAAAQAAAAAAAAABAAEAAQAAay4+UQAAABBmZEFUAAAAAnicY/z/nwEABQMCAGLqLQwAAAAASUVORK5CYII=",
  );
  for (const bytes of [
    animated,
    photo.slice(0, -1),
    new Uint8Array([...photo, 0]),
    new TextEncoder().encode("<svg/>"),
    Uint8Array.fromBase64("UklGRhoAAABXRUJQVlA4TA4AAAAvfwIAAAcQEf0PRET/Aw=="),
  ]) {
    const report = { ...input, question: "waiver", size: bytes.length };
    expect(await site.upload("trip", report, request(bytes))).toMatchObject({ status: "invalid" });
  }
  for (const size of [photo.length - 1, photo.length + 1]) {
    const report = { ...input, question: "waiver", size };
    expect(await site.upload("trip", report, request())).toMatchObject({ status: "invalid" });
  }
  expect(await stored()).toEqual([]);
});

it("permits a PDF page but rejects scripts, missing trailers and fabricated PDFs", async () => {
  const site = await open(options, unlimited);
  const document = await PDFDocument.create();
  const page = document.addPage();
  const action = PDFName.of("OpenAction");
  const destination = document.context.obj([page.ref, "Fit"]);
  document.catalog.set(action, destination);
  const normal = await document.save();
  const goTo = document.context.obj({ S: "GoTo", D: destination });
  document.catalog.set(action, document.context.register(goTo));
  const local = await document.save();
  document.catalog.set(action, document.context.obj({ S: "URI", URI: "external" }));
  const remote = await document.save();
  document.catalog.delete(action);
  document.addJavaScript("test", "app.alert('Hello')");
  const script = await document.save();
  const send = async (bytes: Uint8Array<ArrayBuffer>) => {
    const type = "application/pdf";
    const file = { question: "waiver", size: bytes.length, type, filename: "form.pdf" } as const;
    return (await site.upload("trip", { revision: 1, ...file }, request(bytes))).status;
  };
  expect(await send(new Uint8Array(normal))).toBe("uploaded");
  expect(await send(new Uint8Array(local))).toBe("uploaded");
  for (const bytes of [
    new Uint8Array(remote),
    new Uint8Array(script),
    new Uint8Array(normal.slice(0, -6)),
    new Uint8Array([...normal, 1]),
    new TextEncoder().encode("%PDF-1.7\nxref\nstartxref\n9\n%%EOF"),
  ])
    expect(await send(bytes)).toBe("invalid");
});

it("never spends an upload on a hidden, misplaced or foreign answer", async () => {
  const site = await open(options);
  const photoId = await uploadPhoto(site);
  const waiver = await uploadPhoto(site, "waiver");
  const attempt = submission(photoId);
  const submit = (answers: Record<string, string | boolean>) =>
    site.submit("trip", { ...attempt, answers });
  expect(await site.submit("other", attempt)).toMatchObject({ status: "invalid" });
  expect(await site.submit("trip", attempt, await site.issueGuest())).toMatchObject({
    status: "invalid",
  });
  expect(await submit({ photo: photoId, waiver })).toEqual({
    status: "invalid",
    errors: { waiver: "hidden" },
  });
  expect(await submit({ photo: photoId, bring: true, waiver: photoId })).toEqual({
    status: "invalid",
    errors: { waiver: "file" },
  });
  await site.deliver();
  expect(await sentEmail()).toEqual([]);
  const accepted = await submit({ photo: photoId, bring: true, waiver });
  if (accepted.status !== "accepted") throw new Error(accepted.status);
  const { receipt } = accepted;
  expect((await site.staff("open", { receipt }))?.attachments).toEqual({
    photo: metadata,
    waiver: metadata,
  });
});

it("lets one of two competing submissions claim a file, and emails about that one", async () => {
  const site = await open(options);
  const id = await uploadPhoto(site);
  const results = await Promise.all(
    ["first", "second"].map((key) => site.submit("trip", submission(id, key))),
  );
  expect(results.map(({ status }) => status).sort()).toEqual(["accepted", "invalid"]);
  expect(results).toContainEqual({ status: "invalid", errors: { photo: "file" } });
  await site.deliver();
  expect(await sentEmail()).toHaveLength(1);
});

it("deletes only files that no submission claimed in time", async () => {
  const site = await open(options);
  const id = await uploadPhoto(site);
  const abandoned = await uploadPhoto(site);
  const receipt = await site.accept("trip", submission(id));
  await expireAll();
  expect(await site.submit("trip", submission(abandoned, "late"))).toEqual({
    status: "invalid",
    errors: { photo: "file" },
  });
  expect(await site.runSchedule()).toEqual([]);
  expect(await stored()).toEqual(["forms/" + id]);
  await publish(site);
  await site.runSchedule();
  expect(await site.submit("trip", submission(id))).toEqual({ status: "accepted", receipt });
  expect((await site.download("attachment", { receipt, question: "photo" })).status).toBe(200);
});

it("refuses and deletes an unclaimed upload once staff publish new questions", async () => {
  const site = await open(options);
  const id = await uploadPhoto(site);
  await publish(site);
  expect(await site.submit("trip", { ...submission(id), revision: 2 })).toEqual({
    status: "invalid",
    errors: { photo: "file" },
  });
  await site.runSchedule();
  expect(await stored()).toEqual([]);
});

it("limits what a guest may stage and makes room when files are claimed", async () => {
  const site = await open(options);
  const results = await Promise.all(
    Array.from({ length: 9 }, () => site.upload("trip", input, request())),
  );
  const uploaded = results.filter((result) => result.status === "uploaded");
  expect(uploaded).toHaveLength(8);
  expect(results).toContainEqual({ status: "limited" });
  const another = await site.issueGuest();
  expect(await site.upload("trip", input, request(), another)).toMatchObject({
    status: "uploaded",
  });
  await site.accept("trip", submission(uploaded[0]?.id ?? ""));
  expect(await site.upload("trip", input, request())).toMatchObject({ status: "uploaded" });
});

it("reserves staged bytes across forms for each guest and for the whole environment", async () => {
  const site = await open(options);
  const [guest] = await rows("SELECT id FROM guests_credentials");
  const reserve = (guests: unknown[]) =>
    env.DB.prepare(`INSERT INTO forms_uploads
      (id, form, revision, question, guest_id, filename, type, size, expires_at, status)
      SELECT lower(hex(randomblob(16))), 'other', 1, 'waiver', value, 'form.pdf',
        'application/pdf', 8388608, (unixepoch() + 600) * 1000, 'receiving' FROM json_each(?)`)
      .bind(JSON.stringify(guests))
      .run();
  await reserve([guest?.id, guest?.id, guest?.id]);
  expect(await site.upload("trip", input, request())).toEqual({ status: "limited" });
  await reserve(Array.from({ length: 29 }, () => crypto.randomUUID()));
  const another = await site.issueGuest();
  expect(await site.upload("trip", input, request(), another)).toEqual({ status: "limited" });
  await publish(site, "other");
  expect(await site.upload("trip", input, request())).toMatchObject({ status: "uploaded" });
});

type Bucket = Pick<R2Bucket, "put" | "get" | "delete">;

/** A bucket where something else happens during each write. */
function duringWrite<A>(change: () => Promise<A>, remove?: Bucket["delete"]): Bucket {
  return {
    async put(key: string, value: Uint8Array) {
      const object = await env.FILES.put(key, value, {});
      await change();
      return object;
    },
    get: (key: string) => env.FILES.get(key),
    delete: remove ?? ((keys) => env.FILES.delete(keys)),
  };
}

it("keeps a file whose write overlaps a sweep", async () => {
  const site = await open(options);
  const stale = await uploadPhoto(site);
  await expireAll();
  const files = duringWrite(() => site.runSchedule());
  const writer = await open(options, { files });
  const id = await uploadPhoto(writer);
  expect(await stored()).toEqual(["forms/" + id]);
  expect(id).not.toBe(stale);
  expect(await writer.submit("trip", submission(id))).toMatchObject({ status: "accepted" });
});

it("discards a file when staff publish during its write, even if deleting fails once", async () => {
  const site = await open(options);
  const broken = async () => {
    throw new Error("Temporarily unavailable");
  };
  const writer = await open(options, { files: duringWrite(() => publish(site), broken) });
  await expect(writer.upload("trip", input, request())).rejects.toThrow("Temporarily unavailable");
  expect(await stored()).toHaveLength(1);
  await site.runSchedule();
  expect(await stored()).toEqual([]);
  const next = await open(options, {
    files: duringWrite(() => site.staff("publish", { form: "trip", version: 2 })),
  });
  expect(await next.upload("trip", { ...input, revision: 2 }, request())).toMatchObject({
    status: "changed",
    form: { revision: 3 },
  });
  expect(await stored()).toEqual([]);
});

it("tells a backup which files its requests need, and leaves out abandoned uploads", async () => {
  const site = await open(options, unlimited);
  await uploadPhoto(site);
  const id = await uploadPhoto(site);
  await site.accept("trip", submission(id));
  const [saved] = await rows("SELECT query FROM runtime_files WHERE module = 'forms'");
  expect(await rows(String(saved?.query))).toEqual([{ id }]);
});
