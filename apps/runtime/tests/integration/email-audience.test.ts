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
  signInAgain,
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

it("shows senders only the audience label, name and inputs they can use", async () => {
  const { owner } = await rehearsal();
  const desk = await openAsColleague(owner, "Harper", "desk");
  const role = createStaffClient({ send: owner.send, asRole: () => "desk" });
  const manager = await openAsColleague(owner, "Jo", "manager");
  const writer = await openAsColleague(owner, "Pat", "writer");
  const friends = {
    name: "friends",
    label: "Friends",
    input: { day: { kind: "text" }, hall: { kind: "text" } },
  };
  expect((await desk.call("studio.open", {})).audiences).toEqual([
    { name: "guests", label: "Guests", input: {} },
    friends,
  ]);
  expect((await manager.call("studio.open", {})).audiences).toEqual([friends]);
  expect((await writer.call("studio.open", {})).audiences).toEqual([]);
  expect((await role.call("studio.open", {})).audiences).toEqual([]);
});

it("requires settings, the audience grant and source access outside role preview", async () => {
  const { owner, guests } = await rehearsal();
  const role = createStaffClient({ send: owner.send, asRole: () => "desk" });
  const { comparison } = await owner.call("email.preview_audience", guests);
  for (const caller of [
    role,
    await openAsColleague(owner, "Hal", "helper"),
    await openAsColleague(owner, "Wendy", "writer"),
    await openAsColleague(owner, "Max", "manager"),
  ]) {
    await expect(caller.call("email.preview_audience", guests)).rejects.toMatchObject(denied);
    await expect(caller.call("email.send_draft", { ...guests, comparison })).rejects.toMatchObject(
      denied,
    );
  }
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
  return answerFriends(
    studio.call("email.preview_audience", { ...saved, audience: "friends", input }),
    respond,
  );
}

async function answerFriends<A>(
  pending: Promise<A>,
  respond: (pressedBy: PressedBy) => Promise<Json>,
) {
  const started = env.SITE.fetch("https://site/audience").then((res) => res.json<PressedBy>());
  const press = await Promise.race([started, pending.then(() => null)]);
  if (!press) throw new Error("The site did not select the audience.");
  let reply: Json = { failed: "Selection interrupted" };
  try {
    reply = await respond(press);
  } finally {
    await env.SITE.fetch("https://site/answer-audience", {
      method: "POST",
      body: JSON.stringify({ press: press.press, reply }),
    });
  }
  return pending;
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

it("requires the exact recipients and input but ignores object and result order", async () => {
  const { owner, saved } = await rehearsal();
  const other = { email: "other@home.example" };
  const { comparison } = await friends(owner, saved, async () => ({
    ok: { recipients: [guest, other] },
  }));
  const send = (recipients: Json[], input = place) =>
    answerFriends(
      owner.call("email.send_draft", { ...saved, audience: "friends", input, comparison }),
      async () => ({ ok: { recipients } }),
    );
  await expect(send([guest, { email: "new@home.example" }])).rejects.toMatchObject({
    code: "condition",
    message: expect.not.stringContaining("@"),
  });
  await expect(send([guest, other], { ...place, hall: "C" })).rejects.toMatchObject({
    code: "condition",
  });
  const receipt = await send([other, guest], { hall: "B", day: "Saturday" });
  expect(receipt).toEqual({ communication: expect.any(String) });
  await settle();
  expect((await readEmails()).map(({ to }) => to).sort()).toEqual([guest.email, other.email]);
});

it("refuses an empty audience and a replacement source for the same address", async () => {
  const { owner, guests } = await rehearsal();
  const review = async () => ({
    ...guests,
    comparison: (await owner.call("email.preview_audience", guests)).comparison,
  });
  const stale = { code: "condition" };
  await expect(owner.call("email.send_draft", await review())).rejects.toMatchObject(stale);
  const add = (id: string) =>
    owner.call("records.create", { collection: "guests", id, values: guest });
  await add("one");
  const original = await review();
  await owner.call("records.delete", { collection: "guests", id: "one", forever: false });
  await add("two");
  await expect(owner.call("email.send_draft", original)).rejects.toMatchObject(stale);
  await settle();
  expect(await readEmails()).toEqual([]);
});

it("binds both acceptance and receipt lookup to the reviewer, session, revision and release", async () => {
  const { owner, saved, guests } = await rehearsal();
  const desk = await openAsColleague(owner, "Ana", "desk");
  await owner.call("records.create", { collection: "guests", id: "one", values: guest });
  const { comparison } = await owner.call("email.preview_audience", guests);
  const request = { ...guests, comparison };
  const stale = { code: "condition" };
  await expect(desk.call("email.send_draft", request)).rejects.toMatchObject(stale);
  await owner.call("email.send_draft", request);
  await expect(desk.call("email.send_draft", request)).rejects.toMatchObject(stale);
  const next = await owner.call("email.save_draft", { expected: saved, document });
  await expect(owner.call("email.send_draft", { ...request, ...next })).rejects.toMatchObject(
    stale,
  );
  const current = { ...guests, ...next };
  const preview = await owner.call("email.preview_audience", current);
  const send = () => owner.call("email.send_draft", { ...current, comparison: preview.comparison });
  await owner.call("staff.sign_out", {});
  await signInAgain(owner);
  await expect(send()).rejects.toMatchObject(stale);
  const latest = await owner.call("email.preview_audience", current);
  await openSite(site);
  await expect(
    owner.call("email.send_draft", { ...current, comparison: latest.comparison }),
  ).rejects.toMatchObject(stale);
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
  const attempt = owner.call("email.send_draft", {
    ...saved,
    audience: "friends",
    input: place,
    comparison: direct.comparison,
  });
  await expect(
    answerFriends(attempt, async () => ({
      ok: { recipients: [{ accountId: ok.id }] },
    })),
  ).rejects.toMatchObject({ code: "condition" });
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

it("accepts one send per preview, including overlapping retries and a lost reply after discard", async () => {
  const { owner, guests, saved } = await rehearsal();
  await owner.call("records.create", { collection: "guests", id: "one", values: guest });
  const review = async () => ({
    ...guests,
    comparison: (await owner.call("email.preview_audience", guests)).comparison,
  });
  const request = await review();
  const send = () => owner.call("email.send_draft", request);
  const [receipt, retry] = await Promise.all([send(), send()]);
  expect(receipt).toEqual({ communication: expect.any(String) });
  expect(retry).toEqual(receipt);
  const next = await owner.call("email.send_draft", await review());
  expect(next.communication).not.toBe(receipt.communication);
  await owner.call("email.discard_draft", saved);
  expect(await send()).toEqual(receipt);
  await settle();
  for (const approved of [receipt, next])
    expect(await owner.call("email.summary", approved)).toEqual([{ state: "captured", count: 1 }]);
  expect(await readEmails()).toMatchObject([
    { to: guest.email, subject: document.subject },
    { to: guest.email, subject: document.subject },
  ]);
  const activity = await owner.call("activity.list", {
    search: null,
    cursor: null,
    kinds: ["email_draft"],
  });
  const approvals = activity.items.filter(({ operation }) => operation === "email.send_draft");
  expect(approvals).toMatchObject([{ thing: { id: saved.id } }, { thing: { id: saved.id } }]);
  expect(JSON.stringify(approvals)).not.toMatch(/Rehearsal|Hall B|guest@home|guests/u);
  expect(JSON.stringify(approvals)).not.toContain(request.comparison);
});

it("recovers the winning receipt if another selection fails after the send commits", async () => {
  const { owner, saved } = await rehearsal();
  const { comparison } = await friends(owner, saved, async () => one);
  const send = () =>
    owner.call("email.send_draft", { ...saved, audience: "friends", input: place, comparison });
  let accepted: { communication: string } | undefined;
  const retry = await answerFriends(send(), async () => {
    accepted = await answerFriends(send(), async () => one);
    await owner.call("email.discard_draft", saved);
    return { failed: "The selector is offline" };
  });
  expect(retry).toEqual(accepted);
  await settle();
  expect(await readEmails()).toMatchObject([{ to: guest.email }]);
});

it.each(["sign out", "replace draft", "change role"] as const)(
  "refuses a send if staff %s while the selector runs",
  async (change) => {
    const { owner, saved } = await rehearsal();
    const desk = await openAsColleague(owner, "Ana", "desk");
    const { id } = await desk.call("staff.me", {});
    const admin = await withApp(owner);
    const { comparison } = await friends(desk, saved, async () => one);
    const pending = desk.call("email.send_draft", {
      ...saved,
      audience: "friends",
      input: place,
      comparison,
    });
    const send = answerFriends(pending, async () => {
      if (change === "sign out") await desk.call("staff.sign_out", {});
      if (change === "replace draft")
        await owner.call("email.save_draft", { expected: saved, document });
      if (change === "change role") await admin.call("staff.change_role", { id, role: "helper" });
      return one;
    });
    await expect(send).rejects.toMatchObject(
      change === "replace draft" ? { code: "condition" } : denied,
    );
    await settle();
    expect(await readEmails()).not.toContainEqual(expect.objectContaining({ to: guest.email }));
  },
);

it("opens a second email field's booking and copy only while the sender can read it", async () => {
  const { owner, guests } = await rehearsal({
    ...site,
    roles: {
      ...site.roles,
      desk: {
        label: "Desk",
        can: ["settings.edit", "settings.email_copies", "guests.read", "guests.notify"],
      },
      manager: { label: "Manager", can: ["settings.edit", "settings.email_copies"] },
    },
    collections: {
      guests: {
        made: "records",
        fields: {
          backup: { kind: "text", format: "email" },
          email: { kind: "text", format: "email" },
        },
      },
    },
  });
  const source = { collection: "guests", id: "saturday" };
  await owner.call("records.create", {
    ...source,
    values: { ...guest, backup: "backup@home.example" },
  });
  const desk = await openAsColleague(owner, "Harper", "desk");
  const { comparison } = await desk.call("email.preview_audience", guests);
  const receipt = await desk.call("email.send_draft", { ...guests, comparison });
  await settle();
  const [one] = await desk.call("email.history", receipt);
  if (!one) throw new Error("No delivery for the booking");
  const delivery = { delivery: one.id };
  expect(await desk.call("email.source", delivery)).toEqual(source);
  expect(await desk.call("email.copy", delivery)).toMatchObject({
    state: "available",
    message: { subject: "Rehearsal" },
  });
  const { id } = await desk.call("staff.me", {});
  await (await withApp(owner)).call("staff.change_role", { id, role: "manager" });
  expect(await desk.call("email.summary", receipt)).toEqual([{ state: "captured", count: 1 }]);
  expect(await desk.call("email.source", delivery)).toBeNull();
  expect(await desk.call("email.copy", delivery)).toEqual({ state: "unavailable" });
});
