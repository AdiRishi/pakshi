import { expect, it } from "vitest";

import { asked, business, openDesk, perth, sydney, withoutScope } from "../desk.ts";
import { collection, creating, text } from "../site.ts";

const list = { operation: "records.list", collection: "reminders" };
const artView = {
  list,
  id: "artView",
  name: "Portrait complaints",
  asked: { ...asked, collection: "reminders", where: { requestId: "art" } },
  view: {},
  isCounted: false,
};
const plainView = {
  ...artView,
  id: "plainView",
  name: "Everything",
  asked: { ...artView.asked, where: {} },
};
const peopleView = {
  ...artView,
  list: { operation: "accounts.list", collection: null },
  asked: { search: null, where: { requestId: { in: ["art"] } } },
};
const history = { cursor: null, search: null, total: true, kinds: ["view"] };
const requestId = { kind: "reference", to: "requests", optional: true } as const;

/** Ana and Asha work for the whole site. Their assignments decide which requests they see. */
async function viewDesk() {
  const session = await openDesk();
  const { desk, definition, assign, signInAs } = session;
  const site = {
    ...definition,
    accounts: {
      join: "app",
      signInWith: [],
      fields: { requestId: { ...requestId, visitor: "read" } },
    },
    collections: {
      ...definition.collections,
      reminders: collection("records", { requestId, note: text }),
    },
    roles: {
      ...definition.roles,
      desk: { label: "Desk", can: ["reminders.edit", "people.read", "activity.read"] },
    },
  } as const;
  await desk.release(site);
  await desk.write([creating("reminders", { requestId: "art", note: "Call" }, "one")], business);
  await assign("asha", [sydney]);
  await assign("ana", [sydney]);
  await signInAs("asha");
  return { ...session, site };
}

it.each([
  ["reminder", artView],
  ["people", peopleView],
])(
  "hides a %s view and its activity once the record that it names is out of reach",
  async (_, named) => {
    const { ask, assign, signInAs } = await viewDesk();
    for (const view of [named, plainView])
      expect(await ask("staff.save_view", view)).toEqual({ ok: null });
    const about = { ...history, thing: { kind: "view", collection: null, id: artView.id } };

    await signInAs("ana");
    expect(await ask("activity.list", { ...history, search: "portrait" })).toMatchObject({
      ok: { total: 1, items: [{ isHidden: false, thing: { id: "artView", name: artView.name } }] },
    });

    await assign("ana", [perth]);
    const lines = await ask("activity.list", history);
    expect(lines).toMatchObject({
      ok: {
        items: [
          { thing: { name: "Everything" } },
          { isHidden: true, thing: { id: null, name: null } },
        ],
      },
    });
    expect(JSON.stringify(lines)).not.toMatch(/artView|Portrait/u);
    for (const filter of [{ search: "portrait" }, about])
      expect(await ask("activity.list", { ...history, ...filter })).toMatchObject({
        ok: { total: 0 },
      });

    await assign("ana", [sydney]);
    expect(await ask("activity.list", about)).toMatchObject({ ok: { total: 1 } });
  },
);

it("protects a view that names a request directly by ID", async () => {
  const { ask, assign, signInAs } = await viewDesk();
  const requests = { ...list, collection: "requests" };
  const view = { ...artView, list: requests, asked: { ...asked, where: { id: "art" } } };
  expect(await ask("staff.save_view", view)).toEqual({ ok: null });
  await assign("ana", [perth]);
  await signInAs("ana");
  expect(await ask("staff.views", { list: requests })).toEqual({ ok: [] });
  expect(await ask("activity.list", { ...history, search: "portrait" })).toMatchObject({
    ok: { total: 0 },
  });
  expect(await ask("staff.delete_view", { id: view.id, list: requests })).toMatchObject({
    refused: { code: "not_found" },
  });
});

it("refuses to change or delete a view whose record is out of reach, and frees its name", async () => {
  const { ask, assign, signInAs } = await viewDesk();
  expect(await ask("staff.save_view", artView)).toEqual({ ok: null });
  await assign("ana", [perth]);
  await signInAs("ana");
  const gone = { refused: { code: "not_found" } };
  expect(await ask("staff.delete_view", { id: artView.id, list })).toMatchObject(gone);
  expect(await ask("staff.save_view", { ...plainView, id: artView.id })).toMatchObject(gone);
  expect(await ask("staff.save_view", { ...plainView, name: artView.name })).toEqual({ ok: null });

  await signInAs("asha");
  expect(await ask("staff.views", { list })).toMatchObject({
    ok: expect.arrayContaining([expect.objectContaining({ id: artView.id, asked: artView.asked })]),
  });
});

it("keeps the activity of a deleted view from staff who cannot see its record", async () => {
  const { ask, assign, signInAs } = await viewDesk();
  await ask("staff.save_view", artView);
  expect(await ask("staff.delete_view", { id: artView.id, list })).toEqual({ ok: null });
  await signInAs("ana");
  expect(await ask("activity.list", { ...history, search: "portrait" })).toMatchObject({
    ok: { total: 2 },
  });
  await assign("ana", [perth]);
  expect(await ask("activity.list", { ...history, search: "portrait" })).toMatchObject({
    ok: { total: 0 },
  });
});

it("still protects a broken view after a release removes the field that named the record", async () => {
  const { desk, ask, assign, signInAs, site } = await viewDesk();
  await ask("staff.save_view", artView);
  await desk.release({
    ...site,
    collections: { ...site.collections, reminders: collection("records", { note: text }) },
  });
  await assign("ana", [perth]);
  await signInAs("ana");
  expect(await ask("staff.views", { list })).toEqual({ ok: [] });
  expect(await ask("staff.delete_view", { id: artView.id, list })).toMatchObject({
    refused: { code: "not_found" },
  });
  await assign("ana", [sydney]);
  expect(await ask("staff.views", { list })).toMatchObject({
    ok: [{ id: artView.id, asked: null, problem: expect.stringMatching(/\S/u) }],
  });
  expect(await ask("staff.delete_view", { id: artView.id, list })).toEqual({ ok: null });
});

it("shows the activity of a protected list's views to its assigned staff and not to an unassigned owner", async () => {
  const { ask, assign, signInAs } = await viewDesk();
  const view = {
    ...plainView,
    list: { ...list, collection: "requests" },
    asked,
    name: "Smith family",
  };
  expect(await ask("staff.save_view", view)).toEqual({ ok: null });
  const search = { ...history, search: "smith" };
  await signInAs("ana");
  expect(await ask("activity.list", search)).toMatchObject({ ok: { total: 1 } });
  await assign("asha", []);
  await signInAs("asha");
  expect(await ask("activity.list", search)).toMatchObject({ ok: { total: 0 } });
});

it("applies a new staff scope to the views and activity from before it", async () => {
  const { desk, ask, assign, signInAs, site } = await viewDesk();
  await desk.release(withoutScope(site));
  expect(await ask("staff.save_view", artView)).toEqual({ ok: null });
  await desk.release(site);
  await assign("ana", [sydney]);
  const search = { ...history, search: "portrait" };
  await signInAs("ana");
  expect(await ask("staff.views", { list })).toMatchObject({ ok: [{ id: artView.id }] });
  expect(await ask("activity.list", search)).toMatchObject({ ok: { total: 1 } });
  await assign("asha", [perth]);
  await signInAs("asha");
  expect(await ask("staff.delete_view", { id: artView.id, list })).toMatchObject({
    refused: { code: "not_found" },
  });
  expect(await ask("activity.list", search)).toMatchObject({ ok: { total: 0 } });
});
