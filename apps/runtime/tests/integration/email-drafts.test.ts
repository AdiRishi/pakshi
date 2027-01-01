import { createStaffClient } from "@repo/staff-client";
import { assert, expect, it } from "vitest";

import {
  openAsColleague,
  openAsOwner,
  openSite,
  signInAgain,
  siteOf,
  withApp,
} from "../support/studio.ts";
import { applyRestoreRules } from "./deployer.ts";

const site = siteOf({
  roles: {
    desk: { label: "Desk", can: ["settings.edit"] },
    helper: { label: "Helper", can: ["people.edit"] },
  },
});
const document = {
  language: "en",
  subject: "Saturday rehearsal",
  parts: [{ text: "Hall B" }, { button: { label: "Map", url: "https://maps.example/hall" } }],
};

it("requires settings access for shared drafts and keeps role preview read-only", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const helper = await openAsColleague(owner, "Hal", "helper");
  const desk = createStaffClient({ send: owner.send, asRole: () => "desk" });
  const saved = await owner.call("email.save_draft", { expected: null, document });
  const key = { id: saved.id };
  const denied = { code: "not_allowed" };
  await expect(helper.call("email.drafts", {})).rejects.toMatchObject(denied);
  await expect(helper.call("email.open_draft", key)).rejects.toMatchObject(denied);
  await expect(helper.call("email.save_draft", { expected: null, document })).rejects.toMatchObject(
    denied,
  );
  await expect(helper.call("email.discard_draft", saved)).rejects.toMatchObject(denied);
  await expect(helper.call("email.test_draft", saved)).rejects.toMatchObject(denied);
  expect(await desk.call("email.drafts", {})).toMatchObject([saved]);
  expect(await desk.call("email.open_draft", key)).toMatchObject({ document });
  await expect(desk.call("email.save_draft", { expected: saved, document })).rejects.toMatchObject(
    denied,
  );
  await expect(desk.call("email.discard_draft", saved)).rejects.toMatchObject(denied);
  await expect(desk.call("email.test_draft", saved)).rejects.toMatchObject(denied);
});

it("prevents the owner from overwriting or discarding a colleague's newer edit", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const desk = await openAsColleague(owner, "Dana", "desk");
  const original = await desk.call("email.save_draft", { expected: null, document });
  const { id, revision } = await owner.call("email.open_draft", { id: original.id });
  const expected = { id, revision };
  const change = { ...document, subject: "Sunday rehearsal" };
  const current = await desk.call("email.save_draft", { expected: original, document: change });
  const stale = { code: "condition" };
  await expect(owner.call("email.save_draft", { expected, document })).rejects.toMatchObject(stale);
  await expect(owner.call("email.discard_draft", expected)).rejects.toMatchObject(stale);
  expect(await owner.call("email.open_draft", { id })).toMatchObject({
    ...current,
    document: change,
  });
});

it("keeps the creator's identity when another editor resumes a former colleague's draft", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const desk = await openAsColleague(owner, "Dana", "desk");
  const { members } = await owner.call("staff.list", {});
  const dana = members.find(({ name }) => name === "Dana");
  const olga = members.find(({ name }) => name === "Olga");
  assert.isDefined(dana);
  assert.isDefined(olga);
  const expected = await desk.call("email.save_draft", { expected: null, document });
  const key = { id: expected.id };
  const verified = await withApp(owner);
  await verified.call("staff.remove", { id: dana.id });
  expect(await owner.call("email.open_draft", key)).toMatchObject({
    ...expected,
    createdBy: dana.id,
    updatedBy: dana.id,
    document,
  });
  const change = { ...document, subject: "Sunday rehearsal" };
  const next = await owner.call("email.save_draft", { expected, document: change });
  expect(await owner.call("email.open_draft", key)).toMatchObject({
    ...next,
    createdBy: dana.id,
    updatedBy: olga.id,
    document: change,
  });
});

it("refuses a late save after another editor discards the draft", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const desk = await openAsColleague(owner, "Dana", "desk");
  const expected = await desk.call("email.save_draft", { expected: null, document });
  await owner.call("email.discard_draft", expected);
  await expect(desk.call("email.save_draft", { expected, document })).rejects.toMatchObject({
    code: "condition",
  });
  await expect(owner.call("email.open_draft", { id: expected.id })).rejects.toMatchObject({
    code: "not_found",
  });
  expect(await owner.call("email.drafts", {})).toEqual([]);
});

it("identifies the draft in activity without keeping the subject, words or link", async () => {
  await openSite(site);
  const { call } = await openAsOwner();
  const saved = await call("email.save_draft", { expected: null, document });
  const activity = () =>
    call("activity.list", { search: null, cursor: null, kinds: ["email_draft"] });
  const thing = { id: saved.id, name: "the email draft" };
  await call("email.test_draft", saved);
  expect((await activity()).items[0]).toMatchObject({
    operation: "email.test_draft",
    thing: { ...thing, isGone: false },
    changes: [],
  });
  const next = await call("email.save_draft", {
    expected: saved,
    document: { ...document, parts: [] },
  });
  await call("email.discard_draft", next);
  const { items } = await activity();
  expect(items).toMatchObject([
    { operation: "email.discard_draft", thing: { ...thing, isGone: true }, changes: [] },
    { operation: "email.save_draft", thing, changes: [] },
    { operation: "email.test_draft", thing, changes: [] },
    { operation: "email.save_draft", thing, changes: [] },
  ]);
  expect(JSON.stringify(items)).not.toMatch(/Saturday rehearsal|Hall B|maps\.example/u);
});

it("retains the saved document and revision when applying backup and restore rules", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const saved = await owner.call("email.save_draft", { expected: null, document });
  await applyRestoreRules();
  await signInAgain(owner);
  expect(await owner.call("email.open_draft", { id: saved.id })).toMatchObject({
    ...saved,
    document,
  });
});
