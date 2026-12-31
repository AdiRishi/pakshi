import { Files } from "@repo/files";
import { files } from "@repo/files/contract";
import { fileRoutes } from "@repo/files/runtime";
import { ask as askModule } from "@repo/module/runtime";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { assert, expect, it, onTestFinished } from "vitest";

import { business, openDesk, perth, sydney } from "../desk.ts";

const collection = "requests";
const photoIn = Schema.decodeUnknownSync(
  Schema.Struct({ $image: Schema.Struct({ url: Schema.String }) }),
);

async function pictures(duringCheck?: () => Promise<void>) {
  const session = await openDesk(undefined, duringCheck);
  const { desk, signInAs } = session;
  const web = HttpRouter.toWebHandler(
    fileRoutes.pipe(Layer.provide(Layer.succeedContext(desk.context))),
    { disableLogger: true },
  );
  onTestFinished(() => web.dispose());
  const open = async (url: string, headers: Record<string, string> = {}) =>
    desk.serve(web.handler)(
      new Request(new URL(url, "https://studio.example"), { headers }),
      await signInAs("ana"),
    );
  const id = await desk.saveImage("art.png");
  const photo = { $image: { id, alt: "Art" } };
  const attach = (to: string, value: typeof photo | null = photo) =>
    desk.write(
      [{ change: "update", collection, id: to, values: { photo: value }, if: null }],
      business,
    );
  const see = async (id: string) => {
    const { record } = await desk.staff("records.open", { collection, id }, await signInAs("ana"));
    return photoIn(record.values.photo).$image.url;
  };
  return { ...session, open, id, photo, attach, see };
}

it("rechecks a staff file address after revocation before serving any part or copy", async () => {
  const { attach, see, open, assign } = await pictures();
  await attach("art");
  const url = await see("art");
  const range = { Range: "bytes=0-3" };
  expect((await open(url, range)).status).toBe(206);
  await assign("ana", [perth]);
  expect((await open(url)).status).toBe(403);
  expect((await open(url, range)).status).toBe(403);
  expect((await open(url + "&width=320")).status).toBe(403);
});

it("keeps a shared file open only while a readable record has it", async () => {
  const { attach, see, open, assign } = await pictures();
  await attach("art");
  await attach("dance");
  const url = await see("art");
  await assign("ana", [perth]);
  expect((await open(url)).status).toBe(200);
  await attach("dance", null);
  expect((await open(url)).status).toBe(403);
  await attach("art", null);
  expect((await open(url)).status).toBe(403);
});

it("checks the owner of a former version even though its address names the revision", async () => {
  const { desk, id, ana, attach, open, assign, signInAs } = await pictures();
  await desk.during(Files.use((files) => files.keep([{ id, alt: {} }])));
  await desk.during(
    askModule(files, "replace", { id, by: await desk.saveImage("new.png"), alt: {} }),
    business,
  );
  const library = askModule(files, "open", { id, sight: { theirs: [], others: [] } });
  const {
    medium,
    former: [previous],
  } = await desk.during(library, ana);
  assert(previous);
  await attach("art");
  expect((await open(previous.url)).status).toBe(200);
  await assign("ana", [perth]);
  expect((await open(previous.url)).status).toBe(403);
  expect((await open(medium.url)).status).toBe(200);
  const revoked = await signInAs("ana");
  expect((await desk.during(library, revoked)).former).toHaveLength(0);
  await attach("art", null);
  await expect(
    desk.during(askModule(files, "bring_back", { id, former: previous.id }), revoked),
  ).rejects.toMatchObject({ code: "not_found" });
});

it("stops issuing addresses once a pending upload belongs to an inaccessible branch", async () => {
  const { desk, id, ana, attach, open } = await pictures();
  const describe = () =>
    desk.during(
      Files.use((files) => files.describe([id], { private: true })),
      ana,
    );
  const pending = (await describe()).get(id);
  assert(pending);
  expect((await open(pending.url)).status).toBe(200);
  await attach("drama");
  expect((await describe()).has(id)).toBe(false);
  expect((await open(pending.url)).status).toBe(403);
});

it("only lets an editor reuse a file from a branch they can read", async () => {
  const { ask, assign, photo, attach, desk } = await pictures();
  await attach("drama");
  const target = { collection, id: "new" };
  const create = () =>
    ask("records.create", {
      ...target,
      values: { branchId: "syd", subject: "Acting", seats: 3, photo },
    });
  const editor = { ...sydney, role: "editor" };
  await assign("ana", [editor]);
  expect(await create()).toMatchObject({ refused: { code: "invalid" } });
  expect(await desk.get(collection, target.id, {}, business)).toBeNull();
  await assign("ana", [editor, { target: "mel", role: "reader" }]);
  expect(await create()).toMatchObject({ ok: { values: { photo } } });
});

it("refuses reuse when the source moves during the site's check", async () => {
  const { desk, ask, assign, photo, attach } = await pictures(async () => {
    await desk.write(
      [{ change: "update", collection, id: "dance", values: { branchId: "mel" }, if: null }],
      business,
    );
  });
  await attach("dance");
  await assign("ana", [{ ...sydney, role: "editor" }, perth]);
  const target = { collection, id: "new" };
  const values = { branchId: "syd", subject: "Class", seats: 1, photo };
  expect(await ask("records.create", { ...target, values })).toMatchObject({
    refused: { code: "invalid" },
  });
  expect(await desk.get(collection, target.id, {}, business)).toBeNull();
});

it("does not read a detached private file as a fresh upload", async () => {
  const { desk, id, ana, attach } = await pictures();
  const read = () =>
    desk.during(
      Files.use((files) => files.readBytes(id)),
      ana,
    );
  expect(await read()).toBeInstanceOf(ArrayBuffer);
  await attach("drama");
  await attach("drama", null);
  expect(await read()).toBeUndefined();
});

async function withLibrary() {
  const session = await pictures();
  const { desk, definition, signInAs } = session;
  await desk.release({
    ...definition,
    collections: {
      ...definition.collections,
      pages: { made: "content", fields: { photo: { kind: "image" } } },
    },
  });
  return { ...session, owner: await signInAs("asha") };
}

it("keeps a library picture available for drafts after a scoped record releases it", async () => {
  const { desk, id, photo, attach, owner } = await withLibrary();
  await desk.staff("media.add", { ids: [id] }, owner);
  await attach("drama");
  await attach("drama", null);
  const page = { collection: "pages", id: "front" };
  await desk.staff(
    "content.save_draft",
    { ...page, language: "en", revision: null, values: { photo }, seo: null },
    owner,
  );
  expect(await desk.staff("content.open", page, owner)).toMatchObject({
    languages: [{ values: { photo } }],
  });
});

it("lets an editor reuse a library picture held by a different branch", async () => {
  const { desk, id, photo, attach, owner, assign, signInAs, ask } = await withLibrary();
  await desk.staff("media.add", { ids: [id] }, owner);
  await attach("drama");
  await assign("ana", [{ ...sydney, role: "editor" }]);
  await signInAs("ana");
  const values = { branchId: "syd", subject: "Acting", seats: 3, photo };
  expect(await ask("records.create", { collection, id: "new", values })).toMatchObject({
    ok: { values: { photo } },
  });
});

it("keeps a shared account photo available while the staff member can read people", async () => {
  const { desk, definition, admin, signInAs, attach, photo, open } = await pictures();
  await desk.release({
    ...definition,
    accounts: {
      join: "app",
      signInWith: [],
      fields: { photo: { kind: "image", private: true, optional: true } },
    },
  });
  const id = await desk.account("jo");
  const owner = await signInAs("asha");
  const { version } = await desk.people("accounts.open", { id }, owner);
  await desk.people("accounts.change", { id, version, values: { photo } }, owner);
  await admin("staff.save_role", { id: "desk", label: "Desk", can: ["people.read"] });
  const person = async () => desk.people("accounts.open", { id }, await signInAs("ana"));
  const url = photoIn((await person()).values.photo).$image.url;
  await attach("drama");
  expect(await person()).toMatchObject({ values: { photo } });
  expect((await open(url)).status).toBe(200);
  await desk.write(
    [{ change: "delete", collection, id: "drama", forever: true, if: null }],
    business,
  );
  expect(await person()).toMatchObject({ values: { photo } });
  await admin("staff.save_role", { id: "desk", label: "Desk", can: ["notices.read"] });
  expect((await open(url)).status).toBe(403);
});

it.each([
  ["add", "in_use"],
  ["replace", "not_found"],
] as const)("cannot %s library media with a detached private file", async (operation, code) => {
  const { desk, id, attach, owner } = await withLibrary();
  const original = await desk.saveImage("page.png");
  await desk.staff("media.add", { ids: [original] }, owner);
  await attach("art");
  await attach("art", null);
  const change =
    operation === "add"
      ? desk.staff("media.add", { ids: [id] }, owner)
      : desk.staff("media.replace", { id: original, by: id, alt: {} }, owner);
  await expect(change).rejects.toMatchObject({ code });
});
