import type { PressedBy } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import {
  askAsSite,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
  type Studio,
  withApp,
} from "../support/studio.ts";

const site = siteOf({
  collections: {
    guests: { made: "records", fields: { email: { kind: "text", format: "email" } } },
  },
  permissions: { "guests.notify": "Notify guests" },
  roles: {
    desk: { label: "Desk", can: ["settings.edit", "guests.notify", "guests.read"] },
    helper: { label: "Helper", can: ["guests.notify", "guests.read"] },
    writer: { label: "Writer", can: ["settings.edit", "guests.read"] },
    manager: { label: "Manager", can: ["settings.edit", "guests.notify"] },
  },
  handlers: {
    ...siteOf({}).handlers,
    audiences: [
      {
        name: "guests",
        label: "Guests",
        needs: "guests.notify",
        input: {},
        kind: "collection",
        collection: "guests",
        to: "email",
      },
      {
        name: "friends",
        label: "Friends",
        needs: "guests.notify",
        input: { day: { kind: "text" }, hall: { kind: "text" } },
        kind: "custom",
      },
    ],
  },
});
const document = { language: "en", subject: "Rehearsal", parts: [{ text: "Hall B" }] };

async function rehearsal(definition = site) {
  await openSite(definition);
  const owner = await openAsOwner();
  const saved = await owner.call("email.save_draft", { expected: null, document });
  return { owner, saved, guests: { ...saved, audience: "guests", input: {} } };
}

it("previews only eligible unique guests without saving the selection or sending mail", async () => {
  const { owner, guests, saved } = await rehearsal();
  const add = (id: string, email: string) =>
    owner.call("records.create", { collection: "guests", id, values: { email } });
  await add("one", "guest@home.example");
  await add("two", "Guest@home.example");
  const history = await owner.call("email.history", {});
  const preview = await owner.call("email.preview_audience", guests);
  expect(preview).toEqual({
    counts: { eligible: 1, missing: 0, invalid: 0, excluded: 0, duplicate: 1 },
    comparison: expect.any(String),
  });
  expect(JSON.stringify(preview)).not.toContain("@");
  await settle();
  expect(await owner.call("email.history", {})).toEqual(history);
  expect(await readEmails()).toEqual([]);
  expect(await owner.call("email.open_draft", { id: saved.id })).toMatchObject({
    ...saved,
    document,
  });
});

it("requires settings, the audience grant and source access outside role preview", async () => {
  const { owner, guests } = await rehearsal();
  const role = createStaffClient({ send: owner.send, asRole: () => "desk" });
  for (const caller of [
    role,
    await openAsColleague(owner, "Hal", "helper"),
    await openAsColleague(owner, "Wendy", "writer"),
    await openAsColleague(owner, "Max", "manager"),
  ])
    await expect(caller.call("email.preview_audience", guests)).rejects.toMatchObject({
      code: "not_allowed",
    });
});

const place = { day: "Saturday", hall: "B" };
const guest = { email: "guest@home.example" };
const one = { ok: { recipients: [guest] } };
const denied = { code: "not_allowed" };

async function friends(
  studio: Studio,
  saved: { id: string; revision: string },
  respond: (pressedBy: PressedBy) => Promise<Json>,
  input: Record<string, string> = place,
) {
  const preview = studio.call("email.preview_audience", { ...saved, audience: "friends", input });
  const started = env.SITE.fetch("https://site/audience").then((res) => res.json<PressedBy>());
  const press = await Promise.race([started, preview]);
  if (!("press" in press)) throw new Error("The site did not select the audience.");
  let reply: Json = { failed: "Selection interrupted" };
  try {
    reply = await respond(press);
  } finally {
    await env.SITE.fetch("https://site/answer-audience", {
      method: "POST",
      body: JSON.stringify(reply),
    });
  }
  return preview;
}

it("allows a live callback to read guests, refuses sends and discards a failed selection", async () => {
  const { owner, saved } = await rehearsal();
  await owner.call("records.create", { collection: "guests", id: "one", values: guest });
  const before = await owner.call("email.history", {});
  const result = friends(owner, saved, async (press) => {
    const ask = async (name: string, input: Json) => (await askAsSite(name, input, press)).json();
    expect(await ask("audience.open", "audience:friends")).toMatchObject({ ok: { input: place } });
    const page = await ask("data.list", {
      collection: "guests",
      where: {},
      cursor: null,
      language: null,
      limit: 250,
      orderBy: [],
      include: [],
      withPrivate: false,
      isAll: true,
    });
    expect(page).toMatchObject({ ok: { items: [{ id: "one", ...guest }] } });
    expect(await ask("email.send", { to: guest.email, ...document })).toMatchObject({
      refused: denied,
    });
    return { failed: "Error reading guest@home.example" };
  });
  await expect(result).rejects.toMatchObject({
    code: "condition",
    message: expect.not.stringContaining("@"),
  });
  expect(await owner.call("email.history", {})).toEqual(before);
});

it("compares the exact recipients and input independently of object and result order", async () => {
  const { owner, saved } = await rehearsal();
  const other = { email: "other@home.example" };
  const preview = (recipients: Json[], input = place) =>
    friends(owner, saved, async () => ({ ok: { recipients } }), input);
  const first = await preview([guest, other]);
  expect(first.counts.eligible).toBe(2);
  expect(await preview([other, guest], { hall: "B", day: "Saturday" })).toEqual(first);
  const changed = await preview([guest, { email: "new@home.example" }]);
  expect(changed.counts).toEqual(first.counts);
  expect(changed.comparison).not.toBe(first.comparison);
  const moved = await preview([guest, other], { ...place, hall: "C" });
  expect(moved.comparison).not.toBe(first.comparison);
});

it("requires a fresh comparison for another reviewer, revision, source record or release", async () => {
  const { owner, saved, guests } = await rehearsal();
  const desk = await openAsColleague(owner, "Ana", "desk");
  const add = (id: string) =>
    owner.call("records.create", { collection: "guests", id, values: guest });
  await add("one");
  const first = await owner.call("email.preview_audience", guests);
  const colleague = await desk.call("email.preview_audience", guests);
  expect(colleague.comparison).not.toBe(first.comparison);
  await owner.call("records.delete", { collection: "guests", id: "one", forever: false });
  await add("two");
  const moved = await owner.call("email.preview_audience", guests);
  expect(moved.counts).toEqual(first.counts);
  expect(moved.comparison).not.toBe(first.comparison);
  const next = await owner.call("email.save_draft", { expected: saved, document });
  await expect(owner.call("email.preview_audience", guests)).rejects.toMatchObject({
    code: "condition",
  });
  const review = () => owner.call("email.preview_audience", { ...guests, ...next });
  const changed = await review();
  expect(changed.comparison).not.toBe(moved.comparison);
  await openSite(site);
  expect((await review()).comparison).not.toBe(changed.comparison);
});

it("refuses a draft replaced while the selector is running", async () => {
  const { owner, saved } = await rehearsal();
  const preview = friends(owner, saved, async () => {
    await owner.call("email.save_draft", { expected: saved, document });
    return one;
  });
  await expect(preview).rejects.toMatchObject({ code: "condition" });
});

it("closes nested reads and refuses the result after sign-out on an unscoped site", async () => {
  const { owner, saved } = await rehearsal();
  const preview = friends(owner, saved, async (press) => {
    await owner.call("staff.sign_out", {});
    const opened = await askAsSite("audience.open", "audience:friends", press);
    expect(await opened.json()).toMatchObject({ refused: denied });
    return one;
  });
  await expect(preview).rejects.toMatchObject(denied);
});

it("refuses the result when the reviewer loses settings access during selection", async () => {
  const { owner, saved } = await rehearsal();
  const desk = await openAsColleague(owner, "Ana", "desk");
  const { id } = await desk.call("staff.me", {});
  const admin = await withApp(owner);
  const preview = friends(desk, saved, async () => {
    await admin.call("staff.change_role", { id, role: "helper" });
    return one;
  });
  await expect(preview).rejects.toMatchObject(denied);
});

it("distinguishes a verified account from the same address supplied directly", async () => {
  const { owner, saved } = await rehearsal({
    ...site,
    accounts: { join: "app", fields: {}, signInWith: [] },
    pages: { signIn: "/login" },
  });
  const response = await askAsSite(
    "accounts.sync",
    { id: "app-user", ...guest, emailVerified: true },
    null,
  );
  const { ok } = await response.json<{ ok: { id: string } }>();
  const direct = await friends(owner, saved, async () => one);
  const account = await friends(owner, saved, async () => ({
    ok: { recipients: [{ accountId: ok.id }] },
  }));
  expect(account.counts).toEqual(direct.counts);
  expect(account.comparison).not.toBe(direct.comparison);
});

it("withholds a moved input before opening the audience and reports no partial result", async () => {
  const { owner, saved } = await rehearsal({
    ...site,
    collections: {
      branches: { made: "records", fields: {} },
      guests: {
        made: "records",
        staffScope: "branch",
        fields: {
          branch: { kind: "reference", to: "branches" },
          email: { kind: "text", format: "email" },
        },
      },
    },
    handlers: {
      ...site.handlers,
      audiences: [
        {
          name: "friends",
          label: "Friends",
          kind: "custom",
          needs: "guests.notify",
          input: { booking: { kind: "reference", to: "guests" } },
        },
      ],
    },
  });
  for (const id of ["syd", "per"])
    await owner.call("records.create", { collection: "branches", id, values: {} });
  const record = { collection: "guests", id: "booked" };
  const write = async (change: Json) => {
    const response = await askAsSite("data.write", { changes: [change] }, null);
    expect(await response.json()).toMatchObject({ ok: [{ id: record.id }] });
  };
  await write({ ...record, change: "create", values: { ...guest, branch: "syd" } });
  const { id } = await owner.call("staff.me", {});
  const { revision } = await owner.call("staff.assignments", { id });
  const admin = await withApp(owner);
  await admin.call("staff.save_assignments", {
    id,
    revision,
    directory: "branches",
    assignments: [{ role: "desk", target: "syd" }],
  });
  const preview = friends(
    owner,
    saved,
    async (press) => {
      await write({ ...record, change: "update", values: { branch: "per" }, if: null });
      const opened = await askAsSite("audience.open", "audience:friends", press);
      expect(await opened.json()).toMatchObject({ refused: denied });
      return { failed: "The booking belongs to guest@home.example." };
    },
    { booking: record.id },
  );
  await expect(preview).rejects.toMatchObject({
    code: "condition",
    message: expect.not.stringContaining("@"),
  });
});
