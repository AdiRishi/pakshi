import { expect, it } from "vitest";

import {
  advanceTo,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  signInAgain,
  siteOf,
  type Studio,
  withApp,
} from "../support/studio.ts";
import { applyRestoreRules } from "./deployer.ts";

const site = siteOf({
  roles: {
    desk: { label: "Desk", can: ["settings.edit"] },
    editor: { label: "Editor", can: ["settings.edit", "news.read"] },
  },
  collections: {
    news: { made: "content", fields: { title: { kind: "text" } } },
    reports: { made: "records", fields: { photo: { kind: "image" } } },
    board: { made: "content", fields: { photo: { kind: "image" } } },
  },
});

const pixel =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const upload = (studio: Studio, name: string, bytes = Uint8Array.fromBase64(pixel), image = true) =>
  studio.upload(new File([bytes], name, { type: "image/png" }), {
    accepts: { image, types: null, maxMb: null },
  });

const notice = (file: string | null, alt = "Hall A & B") => ({
  language: "en",
  subject: "Venue change",
  parts: [{ text: "Meet upstairs." }, { picture: { file, alt } }, { text: "Use the stairs." }],
});

it("previews a library picture at the site address in both formats without holding it", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const { id } = await upload(owner, "map.png");
  await owner.call("media.add", { ids: [id] });
  const editor = await openAsColleague(owner, "Edda", "editor");
  const { medium } = await editor.call("media.open", { id });
  const preview = await editor.call("email.preview_draft", notice(id));
  const url = `https://site.example${medium.url}`;
  expect(preview.html).toContain(`src="${url}"`);
  expect(preview.html).toMatch(/Meet upstairs\..*alt="Hall A &amp; B".*Use the stairs\./su);
  expect(preview.text).toContain(`Meet upstairs.\n\nHall A & B\n${url}\n\nUse the stairs.`);
  await owner.call("media.delete", { ids: [id] });
});

const invalidPicture = { code: "invalid", fields: ["parts.1"] };

it("saves a missing picture or description but requires both for preview", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const { id } = await upload(owner, "map.png");
  await owner.call("media.add", { ids: [id] });
  for (const document of [notice(null), notice(id, "  ")]) {
    const saved = await owner.call("email.save_draft", { expected: null, document });
    const opened = await owner.call("email.open_draft", { id: saved.id });
    expect(opened.document).toEqual(document);
    await expect(owner.call("email.preview_draft", opened.document)).rejects.toMatchObject(
      invalidPicture,
    );
  }
});

it("refuses unclaimed uploads and private record pictures even for the owner", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const uploadOnly = await upload(owner, "new.png");
  const report = await upload(owner, "report.png");
  await owner.call("records.create", {
    collection: "reports",
    id: crypto.randomUUID(),
    values: { photo: { $image: { id: report.id, alt: "Report" } } },
  });
  for (const file of [uploadOnly.id, report.id]) {
    const document = notice(file);
    await expect(
      owner.call("email.save_draft", { expected: null, document }),
    ).rejects.toMatchObject(invalidPicture);
    await expect(owner.call("email.preview_draft", document)).rejects.toMatchObject(invalidPicture);
  }
  expect(await owner.call("email.drafts", {})).toEqual([]);
});

it("requires a decoded PNG, JPEG or GIF of at most 1 MB in Media", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const claimed = await upload(
    owner,
    "claimed.png",
    new TextEncoder().encode("not a picture"),
    false,
  );
  const webp = await upload(
    owner,
    "photo.png",
    Uint8Array.fromBase64("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"),
  );
  const large = new Uint8Array(1_000_001);
  large.set(Uint8Array.fromBase64(pixel));
  const oversized = await upload(owner, "large.png", large);
  const ids = [claimed.id, webp.id, oversized.id];
  await owner.call("media.add", { ids });
  for (const file of ids) {
    const document = notice(file);
    await expect(
      owner.call("email.save_draft", { expected: null, document }),
    ).rejects.toMatchObject(invalidPicture);
    await expect(owner.call("email.preview_draft", document)).rejects.toMatchObject(invalidPicture);
  }
});

it("hides only the picture that becomes restricted and lets the editor remove it", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const editor = await openAsColleague(owner, "Edda", "editor");
  const map = await upload(owner, "map.png");
  const sign = await upload(owner, "sign.png");
  await owner.call("media.add", { ids: [map.id, sign.id] });
  const entrance = { picture: { file: sign.id, alt: "Entrance" } };
  const directions = notice(map.id);
  const document = { ...directions, parts: [...directions.parts, entrance] };
  const expected = await editor.call("email.save_draft", { expected: null, document });
  const key = { id: expected.id };
  await owner.call("content.save_draft", {
    collection: "board",
    id: "march",
    language: "en",
    values: { photo: { $image: { id: map.id, alt: "Board" } } },
    seo: null,
    revision: null,
  });
  const opened = await editor.call("email.open_draft", key);
  expect(opened.document.parts).toEqual([
    { text: "Meet upstairs." },
    { picture: null },
    { text: "Use the stairs." },
    entrance,
  ]);
  await expect(editor.call("email.preview_draft", document)).rejects.toMatchObject(invalidPicture);
  await expect(editor.call("email.test_draft", expected)).rejects.toMatchObject(invalidPicture);
  await expect(editor.call("email.save_draft", { expected, document })).rejects.toMatchObject(
    invalidPicture,
  );
  await expect(
    editor.call("email.save_draft", { expected, document: opened.document }),
  ).rejects.toMatchObject(invalidPicture);
  expect((await owner.call("email.open_draft", key)).document).toEqual(document);
  const parts = opened.document.parts.filter(
    (part) => !("picture" in part && part.picture === null),
  );
  await editor.call("email.save_draft", { expected, document: { ...opened.document, parts } });
  expect((await owner.call("media.open", { id: map.id })).isHeld).toBe(false);
  expect((await owner.call("media.open", { id: sign.id })).isHeld).toBe(true);
});

it("rechecks library access after a role change and allows discard without it", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const editor = await openAsColleague(owner, "Edda", "editor");
  const { id } = await upload(owner, "map.png");
  await owner.call("media.add", { ids: [id] });
  const document = notice(id);
  const expected = await editor.call("email.save_draft", { expected: null, document });
  const staff = await editor.call("staff.me", {});
  await (await withApp(owner)).call("staff.change_role", { id: staff.id, role: "desk" });
  const opened = await editor.call("email.open_draft", { id: expected.id });
  expect(opened.document.parts[1]).toEqual({ picture: null });
  await expect(editor.call("email.preview_draft", document)).rejects.toMatchObject(invalidPicture);
  await expect(editor.call("email.test_draft", expected)).rejects.toMatchObject(invalidPicture);
  await expect(editor.call("email.save_draft", { expected, document })).rejects.toMatchObject(
    invalidPicture,
  );
  await editor.call("email.discard_draft", expected);
  await owner.call("media.delete", { ids: [id] });
});

it("holds pictures for the saved revision and ignores stale edits and discards", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const first = await upload(owner, "first.png");
  const next = await upload(owner, "next.png");
  const replacement = await upload(owner, "other.png");
  await owner.call("media.add", { ids: [first.id, next.id] });
  const expected = await owner.call("email.save_draft", {
    expected: null,
    document: notice(first.id),
  });
  const held = { code: "in_use" };
  await expect(
    owner.call("media.replace", { id: first.id, by: replacement.id, alt: {} }),
  ).rejects.toMatchObject(held);
  const current = await owner.call("email.save_draft", { expected, document: notice(next.id) });
  const stale = { code: "condition" };
  await expect(
    owner.call("email.save_draft", { expected, document: notice(first.id) }),
  ).rejects.toMatchObject(stale);
  await expect(owner.call("email.discard_draft", expected)).rejects.toMatchObject(stale);
  await owner.call("media.delete", { ids: [first.id] });
  await expect(owner.call("media.delete", { ids: [next.id] })).rejects.toMatchObject(held);
  await owner.call("email.discard_draft", current);
  await owner.call("media.delete", { ids: [next.id] });
});

it("keeps a picture until the last shared draft releases it", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const { id } = await upload(owner, "map.png");
  await owner.call("media.add", { ids: [id] });
  const document = notice(id);
  const first = await owner.call("email.save_draft", { expected: null, document });
  const second = await owner.call("email.save_draft", { expected: null, document });
  await owner.call("email.discard_draft", first);
  await expect(owner.call("media.delete", { ids: [id] })).rejects.toMatchObject({ code: "in_use" });
  await owner.call("email.save_draft", { expected: second, document: notice(null) });
  await owner.call("media.delete", { ids: [id] });
});

it("delivers the previewed map only to the requesting editor after the owner discards the draft", async () => {
  await openSite({ ...site, languages: ["en", "fr"] });
  const owner = await openAsOwner();
  const editor = await openAsColleague(owner, "Edda", "editor");
  const { id } = await upload(owner, "map.png");
  await owner.call("media.add", { ids: [id] });
  const document = {
    language: "fr",
    subject: "  Changement   de salle ",
    parts: [
      { text: "Rendez-vous au premier étage." },
      { picture: { file: id, alt: "Salles A et B" } },
      { button: { label: "Plan", url: "https://maps.example/hall" } },
    ],
  };
  const saved = await owner.call("email.save_draft", { expected: null, document });
  const preview = await editor.call("email.preview_draft", document);
  await editor.call("email.test_draft", saved);
  expect(await editor.call("email.history", {})).toContainEqual(
    expect.objectContaining({ state: "queued", language: "fr", test: true, template: null }),
  );
  await owner.call("email.discard_draft", saved);
  await expect(owner.call("media.delete", { ids: [id] })).rejects.toMatchObject({ code: "in_use" });
  await settle();
  expect(
    (await readEmails()).filter(({ subject }) => subject === "Changement de salle"),
  ).toMatchObject([{ ...preview, to: "edda@site.example", replyTo: null }]);
  const replacement = await upload(owner, "other.png");
  await expect(
    owner.call("media.replace", { id, by: replacement.id, alt: {} }),
  ).rejects.toMatchObject({
    code: "in_use",
  });
});

it("releases a map after the last test leaves history even if the draft has changed", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const { id } = await upload(owner, "map.png");
  await owner.call("media.add", { ids: [id] });
  const saved = await owner.call("email.save_draft", { expected: null, document: notice(id) });
  const day = 86_400_000;
  const start = Date.now();
  await owner.call("email.test_draft", saved);
  await advanceTo(start + 4 * day);
  await signInAgain(owner);
  await owner.call("email.test_draft", saved);
  await owner.call("email.save_draft", { expected: saved, document: notice(null) });
  await advanceTo(start + 33 * day);
  await signInAgain(owner);
  await expect(owner.call("media.delete", { ids: [id] })).rejects.toMatchObject({ code: "in_use" });
  await advanceTo(start + 37 * day);
  await signInAgain(owner);
  await owner.call("media.delete", { ids: [id] });
});

it("does not replay a pending test on restore or leave its picture locked forever", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const { id } = await upload(owner, "map.png");
  await owner.call("media.add", { ids: [id] });
  const saved = await owner.call("email.save_draft", { expected: null, document: notice(id) });
  await owner.call("email.test_draft", saved);
  await owner.call("email.discard_draft", saved);
  await applyRestoreRules();
  await advanceTo(Date.now() + 33 * 86_400_000);
  await signInAgain(owner);
  expect(await readEmails()).not.toContainEqual(
    expect.objectContaining({ subject: "Venue change" }),
  );
  await owner.call("media.delete", { ids: [id] });
});
