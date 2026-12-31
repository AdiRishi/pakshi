import { assert, expect, it } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { asked, business, listing, openDesk, perth, sydney } from "../desk.ts";
import { collection, creating, text } from "../site.ts";

const requestId = { kind: "reference", to: "requests" } as const;
const reminders = { ...listing, collection: "reminders" };
const hidden = { collection: "reminders", id: "late" };
const visible = { collection: "reminders", id: "early" };
const choices = { collection: "reminders", to: "requests", language: "en", search: null };
const nested = [{ id: "next", requestId: "drama", note: "Call tomorrow" }];
const mixed = { requestId: "drama", requestIds: ["art", "drama", "dance"], followUps: nested };

const followUps = {
  kind: "list",
  fields: { requestId: { ...requestId, optional: true }, note: text },
  optional: true,
} as const;
const requestIds = { ...requestId, many: true, optional: true } as const;
const everywhere = [{ target: null, role: "reader" }];

async function linkedDesk(check?: (request: Request) => Promise<Response>) {
  const session = await openDesk(
    undefined,
    undefined,
    check ?? (async () => Response.json({ ok: { message: "Sent" } })),
  );
  const { desk, definition, assign, signInAs } = session;
  await desk.release({
    ...definition,
    accounts: {
      join: "app",
      signInWith: [],
      fields: {
        requestId: { ...requestId, optional: true, visitor: "read" },
        requestIds: { ...requestId, many: true, optional: true, visitor: "read" },
      },
    },
    collections: {
      ...definition.collections,
      reminders: collection("records", {
        requestId,
        requestIds,
        followUps,
        note: { kind: "text", optional: true },
      }),
      pages: collection("content", { requestId, requestIds, followUps }),
      enquiries: collection("form", { requestId }),
    },
    handlers: {
      ...definition.handlers,
      ...(check && { checks: ["reminders", "pages"] }),
      events: ["content.published", "access.started", "access.ended"].map((event) => ({
        event,
        name: "Hear it",
      })),
      actions: [
        {
          name: "send",
          collection: "reminders",
          label: "Send",
          needs: "reminders.edit",
          input: { requestId },
        },
      ],
    },
  });
  await desk.write(
    [
      creating("reminders", { requestId: "art" }, visible.id),
      creating("reminders", mixed, hidden.id),
    ],
    business,
  );
  await assign("asha", [sydney, perth]);
  const owner = await signInAs("asha");
  return { ...session, owner };
}

it("shows only the assigned directory labels without granting directory access", async () => {
  const { ask, assign } = await openDesk();
  const branches = { ...choices, collection: "requests", to: "branches" };
  expect(await ask("records.choices", branches)).toEqual({
    ok: expect.arrayContaining([
      { id: "syd", title: "Sydney" },
      { id: "per", title: "Perth" },
    ]),
  });
  expect(await ask("records.choices", { ...branches, search: "Melbourne" })).toEqual({ ok: [] });
  expect(await ask("records.open", { collection: "branches", id: "syd" })).toMatchObject({
    refused: { code: "not_allowed" },
  });
  await assign("ana", [perth]);
  expect(await ask("records.choices", branches)).toEqual({ ok: [{ id: "per", title: "Perth" }] });
});

it("selects eligible choices before taking the newest fifty and rechecks on revocation", async () => {
  const { desk, ask, assign } = await linkedDesk();
  await desk.write(
    Array.from({ length: 50 }, (_, index) =>
      creating(
        "requests",
        { branchId: "mel", seats: 1, subject: "Extra " + index },
        "extra" + index,
      ),
    ),
    business,
  );
  expect(await ask("records.choices", choices)).toEqual({
    ok: [
      { id: "music", title: "Sydney music" },
      { id: "dance", title: "Perth dance" },
      { id: "art", title: "Sydney art" },
    ],
  });
  await assign("asha", []);
  expect(await ask("records.choices", choices)).toEqual({ ok: [] });
});

it("omits inaccessible IDs and inherited titles from records, lists and CSV", async () => {
  const { ask } = await linkedDesk();
  const opened = await ask("records.open", hidden);
  expect(opened).toMatchObject({
    ok: {
      record: {
        title: "",
        values: {
          requestId: null,
          requestIds: ["art", "dance"],
          followUps: [{ id: "next", requestId: null, note: "Call tomorrow" }],
        },
      },
    },
  });
  const page = await ask("records.list", reminders);
  expect(page).toMatchObject({ ok: { total: 2, items: [{ title: "" }, { title: "Sydney art" }] } });
  const sheet = await ask("records.export", { ...asked, collection: "reminders" });
  expect(sheet).toMatchObject({ ok: { csv: expect.stringContaining("Sydney art") } });
  for (const result of [opened, page, sheet]) expect(JSON.stringify(result)).not.toContain("drama");
});

it("does not match an inaccessible inherited name or ID, including among several links", async () => {
  const { ask } = await linkedDesk();
  for (const filter of [
    { search: "Melbourne drama" },
    { where: { requestId: "drama" } },
    { where: { requestIds: { has: "drama" } } },
  ]) {
    expect(await ask("records.list", { ...reminders, ...filter })).toMatchObject({
      ok: { total: 0 },
    });
  }
  expect(await ask("records.list", { ...reminders, search: "Sydney art" })).toMatchObject({
    ok: { total: 1, items: [{ id: "early" }] },
  });
});

it("checks each target when resolving titles even for a site owner", async () => {
  const { ask } = await linkedDesk();
  const entries = ["art", "drama"].map((id) => ({ collection: "requests", id }));
  expect(await ask("entries.titles", { entries })).toEqual({
    ok: [{ collection: "requests", id: "art", title: "Sydney art" }],
  });
});

it("uses the same visibility in site reads and includes while leaving independent work intact", async () => {
  const { desk, owner } = await linkedDesk();
  const options = { include: ["request"] };
  expect(await desk.get("reminders", "late", options, owner)).toMatchObject({
    requestId: null,
    request: null,
    requestIds: ["art", "dance"],
  });
  expect(await desk.count("reminders", { where: { requestId: "drama" } }, owner)).toBe(0);
  expect(
    await desk.count("reminders", { where: { request: { subject: "Melbourne drama" } } }, owner),
  ).toBe(0);
  expect(await desk.get("reminders", "late", options, business)).toMatchObject({
    ...mixed,
    request: { subject: "Melbourne drama" },
  });
});

it("rejects a new hidden reference in a list and leaves existing links alone on other edits", async () => {
  const { desk, ask, owner } = await linkedDesk();
  const { record } = await desk.staff("records.open", visible, owner);
  expect(
    await ask("records.change", {
      ...visible,
      version: record.version,
      values: { followUps: nested },
    }),
  ).toMatchObject({ refused: { code: "invalid" } });
  const { record: other } = await desk.staff("records.open", hidden, owner);
  expect(
    await ask("records.change", { ...hidden, version: other.version, values: { note: "Keep" } }),
  ).toMatchObject({ ok: { values: { note: "Keep" } } });
  expect(await desk.get("reminders", "late", {}, business)).toMatchObject({
    ...mixed,
    note: "Keep",
  });
});

it("checks proposed links before saving a record or sending action input", async () => {
  const { ask } = await linkedDesk();
  const send = (requestId: string) =>
    ask("records.run_action", {
      ...visible,
      action: "send",
      language: "en",
      input: { requestId },
    });
  expect(
    await ask("records.create", { collection: "reminders", id: "new", values: mixed }),
  ).toMatchObject({ refused: { code: "invalid" } });
  expect(await send("drama")).toMatchObject({ refused: { code: "invalid" } });
  expect(await send("art")).toMatchObject({ ok: { message: "Sent" } });
});

it("rechecks links when opening a draft and refuses inaccessible draft choices", async () => {
  const { ask, assign } = await linkedDesk();
  const page = { collection: "pages", id: "front" };
  const save = (requestId: string) =>
    ask("content.save_draft", {
      ...page,
      revision: null,
      language: "en",
      values: { requestId },
      seo: null,
    });
  expect(await save("drama")).toMatchObject({ refused: { code: "invalid" } });
  expect(await save("art")).toHaveProperty("ok.revision");
  await assign("asha", [perth]);
  const draft = await ask("content.open", page);
  expect(draft).toMatchObject({ ok: { languages: [{ values: { requestId: null } }], titles: [] } });
});

it("does not turn a directory label into a readable record through an include or filter", async () => {
  const { desk, ana } = await openDesk();
  expect(await desk.get("requests", "art", { include: ["branch"] }, ana)).toMatchObject({
    branchId: "syd",
    branch: null,
  });
  expect(await desk.count("requests", { where: { branch: { name: "Sydney" } } }, ana)).toBe(0);
  expect(await desk.get("requests", "art", { include: ["branch"] }, business)).toMatchObject({
    branch: { name: "Sydney" },
  });
});

it("hides a saved view naming a linked record after its assignment is revoked", async () => {
  const { ask, assign } = await linkedDesk();
  const list = { operation: "records.list", collection: "reminders" };
  expect(
    await ask("staff.save_view", {
      list,
      id: "art",
      name: "Art reminders",
      asked: { ...asked, collection: "reminders", where: { requestId: "art" } },
      view: {},
      isCounted: true,
    }),
  ).toEqual({ ok: null });
  await assign("asha", [perth]);
  expect(await ask("staff.views", { list })).toEqual({ ok: [] });
});

it("counts inaccessible links with missing links and never groups by a hidden ID", async () => {
  const { desk, owner } = await linkedDesk();
  expect(await desk.tally({ collection: "reminders", by: ["requestId"] }, owner)).toEqual([
    { group: { requestId: null }, count: 1, sum: null },
    { group: { requestId: "art" }, count: 1, sum: null },
  ]);
});

it("never names an inaccessible dependent in a deletion conflict", async () => {
  const { ask } = await linkedDesk();
  const refusal = await ask("records.delete", {
    collection: "branches",
    id: "mel",
    forever: false,
  });
  expect(refusal).toMatchObject({ refused: { code: "in_use" } });
  expect(JSON.stringify(refusal)).not.toContain("drama");
});

it("checks a person's reference on save and again when staff open or filter people", async () => {
  const { desk, ask, assign, owner } = await linkedDesk();
  const id = await desk.account("jo");
  const { version } = await desk.people("accounts.open", { id }, owner);
  const change = (requestId: string) =>
    ask("accounts.change", { id, version, values: { requestId } });
  expect(await change("drama")).toMatchObject({ refused: { code: "invalid" } });
  expect(await change("art")).toMatchObject({ ok: { values: { requestId: "art" } } });
  const people = { search: null, cursor: null, limit: 10, total: true };
  expect(await ask("accounts.list", { ...people, where: { requestId: "art" } })).toMatchObject({
    ok: { total: 1 },
  });
  await assign("asha", [perth]);
  expect(await ask("accounts.open", { id })).toMatchObject({ ok: { values: { requestId: null } } });
  expect(await ask("accounts.list", people)).toMatchObject({
    ok: { items: [{ values: { requestId: null } }] },
  });
  expect(await ask("accounts.list", { ...people, where: { requestId: "art" } })).toMatchObject({
    ok: { total: 0 },
  });
});

it("keeps the remaining request searchable when a person has several links", async () => {
  const { desk, ask, assign, owner } = await linkedDesk();
  const id = await desk.account("jo");
  const { version } = await desk.people("accounts.open", { id }, owner);
  await desk.people(
    "accounts.change",
    { id, version, values: { requestIds: ["art", "dance"] } },
    owner,
  );
  await assign("asha", [perth]);
  const find = (has: string) =>
    ask("accounts.list", {
      search: null,
      cursor: null,
      limit: 10,
      total: true,
      where: { requestIds: { has } },
    });
  expect(await find("dance")).toMatchObject({
    ok: { total: 1, items: [{ id, values: { requestIds: ["dance"] } }] },
  });
  expect(await find("art")).toMatchObject({ ok: { total: 0 } });
});

it("checks the linked record before giving a person access and hides a revoked grant", async () => {
  const { desk, ask, assign } = await linkedDesk();
  const accountId = await desk.account("jo");
  const give = (id: string) =>
    ask("access.give", { accountId, opens: { requests: id }, until: null });
  expect(await give("drama")).toMatchObject({ refused: { code: "not_allowed" } });
  expect(await give("art")).toEqual({ ok: null });
  expect(await ask("access.list", { accountId })).toMatchObject({ ok: [{ opens: "art" }] });
  await assign("asha", [perth]);
  expect(await ask("access.list", { accountId })).toEqual({ ok: [] });
  expect(await ask("access.end", { accountId, opens: { requests: "art" } })).toMatchObject({
    refused: { code: "not_allowed" },
  });
});

it("does not retain an inherited title on published versions after revocation", async () => {
  const { desk, ask, owner, assign } = await linkedDesk();
  const page = { collection: "pages", id: "front" };
  const { revision } = await desk.staff(
    "content.save_draft",
    {
      ...page,
      revision: null,
      language: "en",
      values: { requestId: "art" },
      seo: null,
    },
    owner,
  );
  const published = await desk.staff(
    "content.publish",
    { ...page, revision, languages: ["en"] },
    owner,
  );
  expect(await ask("content.versions", page)).toMatchObject({ ok: [{ title: "Sydney art" }] });
  await assign("asha", [perth]);
  expect(await ask("content.versions", page)).toMatchObject({ ok: [{ title: "" }] });
  expect(await ask("content.online", { ...page, revision: published.revision })).toMatchObject({
    ok: { titles: [], languages: [{ values: { requestId: null } }] },
  });
});

it("limits form answers with references to the assigned targets", async () => {
  const { desk, ask } = await linkedDesk();
  await desk.write([creating("enquiries", { requestId: "drama" }, "answer")], business);
  const answer = await ask("records.open", { collection: "enquiries", id: "answer" });
  expect(answer).toMatchObject({
    ok: { record: { values: { requestId: null }, title: "" }, titles: [] },
  });
  expect(
    await ask("records.list", { ...listing, collection: "enquiries", search: "drama" }),
  ).toMatchObject({ ok: { total: 0 } });
});

it("hides a people view naming a request the staff member can no longer read", async () => {
  const { ask, assign } = await linkedDesk();
  const list = { operation: "accounts.list", collection: null };
  expect(
    await ask("staff.save_view", {
      list,
      id: "following",
      name: "Following",
      asked: { search: null, where: { requestId: { in: ["art", "dance"] } } },
      view: {},
      isCounted: false,
    }),
  ).toEqual({ ok: null });
  await assign("asha", [perth]);
  expect(await ask("staff.views", { list })).toEqual({ ok: [] });
});

it("uses the target's own read permission when two collections share a directory", async () => {
  const { desk, ask, assign, signInAs, definition } = await openDesk();
  await desk.release({
    ...definition,
    collections: {
      ...definition.collections,
      notices: collection("records", {
        subject: text,
        appointmentId: { kind: "reference", to: "appointments", optional: true },
      }),
    },
  });
  await desk.write(
    [creating("notices", { subject: "Visit", appointmentId: "visit" }, "visitNotice")],
    business,
  );
  await assign("ana", [sydney, perth]);
  await signInAs("ana");
  const open = () => ask("records.open", { collection: "notices", id: "visitNotice" });
  expect(await open()).toMatchObject({
    ok: { record: { values: { appointmentId: null } }, titles: [] },
  });
  await signInAs("ben");
  expect(await open()).toMatchObject({
    ok: {
      record: { values: { appointmentId: "visit" } },
      titles: [{ id: "visit", title: "Perth" }],
    },
  });
});

it("does not let an earlier draft put back a link after access was revoked", async () => {
  const { desk, owner, ask, assign } = await linkedDesk();
  const page = { collection: "pages", id: "music" };
  const save = (requestId: string, revision: string | null) =>
    desk.staff(
      "content.save_draft",
      {
        ...page,
        revision,
        language: "en",
        values: { requestId },
        seo: null,
      },
      owner,
    );
  const original = await save("art", null);
  const published = await desk.staff(
    "content.publish",
    { ...page, revision: original.revision, languages: ["en"] },
    owner,
  );
  const updated = await save("dance", published.revision);
  await assign("asha", [perth]);
  expect(
    await ask("content.restore_version", { ...page, number: 1, revision: updated.revision }),
  ).toMatchObject({ refused: { code: "invalid" } });
  expect(await ask("content.open", page)).toMatchObject({
    ok: { languages: [{ values: { requestId: "dance" } }] },
  });
});

it("keeps unseen links when staff resubmit the displayed fields and reorder rows", async () => {
  const { desk, owner, ask } = await linkedDesk();
  const { record } = await desk.staff("records.open", hidden, owner);
  const { requestIds, followUps } = record.values;
  assert(Array.isArray(requestIds) && Array.isArray(followUps));
  const row = followUps[0];
  assert(row && typeof row === "object" && !Array.isArray(row));
  const saved = await ask("records.change", {
    ...hidden,
    version: record.version,
    values: {
      ...record.values,
      requestIds: [...requestIds, "music"],
      followUps: [
        { id: "first", requestId: "dance", note: "First" },
        { ...row, note: "Later" },
      ],
    },
  });
  expect(saved).toMatchObject({
    ok: { values: { requestId: null, requestIds: ["art", "dance", "music"] } },
  });
  expect(JSON.stringify(saved)).not.toContain("drama");
  expect(await desk.get("reminders", "late", {}, business)).toMatchObject({
    requestId: "drama",
    requestIds: ["art", "drama", "dance", "music"],
    followUps: [
      { id: "first", requestId: "dance" },
      { id: "next", requestId: "drama", note: "Later" },
    ],
  });
});

it("refuses replacing a hidden link or removing its row", async () => {
  const { desk, owner, ask } = await linkedDesk();
  const { record } = await desk.staff("records.open", hidden, owner);
  for (const values of [
    { requestId: "art" },
    { followUps: [] },
    { followUps: [{ id: "other", requestId: null, note: "Moved" }] },
  ]) {
    expect(
      await ask("records.change", { ...hidden, version: record.version, values }),
    ).toHaveProperty("refused");
  }
  expect(await desk.get("reminders", "late", {}, business)).toMatchObject(mixed);
});

it("keeps hidden account links on a form edit while allowing changes to visible links", async () => {
  const { desk, ask, assign } = await linkedDesk();
  const id = await desk.account("jo");
  await desk.people(
    "accounts.update",
    { id, changes: { requestId: "drama", requestIds: mixed.requestIds } },
    business,
  );
  const { version } = await desk.people("accounts.open", { id }, business);
  const saved = await ask("accounts.change", {
    id,
    version,
    values: { requestId: null, requestIds: ["dance", "music"] },
  });
  expect(saved).toMatchObject({
    ok: { values: { requestId: null, requestIds: ["dance", "music"] } },
  });
  await assign("asha", everywhere);
  expect(await ask("accounts.open", { id })).toMatchObject({
    ok: { values: { requestId: "drama", requestIds: ["dance", "drama", "music"] } },
  });
});

it("keeps hidden draft links when staff edit another value in the same row", async () => {
  const { desk, ask, assign } = await linkedDesk();
  const page = { collection: "pages", id: "front", language: "en", seo: null };
  const { revision } = await desk.staff(
    "content.save_draft",
    { ...page, revision: null, values: mixed },
    business,
  );
  expect(
    await ask("content.save_draft", {
      ...page,
      revision,
      values: {
        requestId: null,
        requestIds: ["dance"],
        followUps: [{ id: "next", requestId: null, note: "Later" }],
      },
    }),
  ).toHaveProperty("ok.revision");
  await assign("asha", everywhere);
  expect(await ask("content.open", { collection: "pages", id: "front" })).toMatchObject({
    ok: {
      languages: [
        {
          values: {
            requestId: "drama",
            requestIds: ["dance", "drama"],
            followUps: [{ id: "next", requestId: "drama", note: "Later" }],
          },
        },
      ],
    },
  });
});

it("requires an explicit All read assignment for a collection grant", async () => {
  const { desk, ask, assign } = await linkedDesk();
  const accountId = await desk.account("jo");
  const opens = { requests: "all" };
  const give = () => ask("access.give", { accountId, opens, until: null });
  const end = () => ask("access.end", { accountId, opens });
  const list = () => ask("access.list", { accountId });
  await desk.write(
    [creating("requests", { branchId: "syd", subject: "Named all", seats: 1 }, "all")],
    business,
  );
  await assign("asha", [{ target: null, role: "desk" }]);
  expect(await give()).toHaveProperty("refused");
  const each = [sydney, perth, { target: "mel", role: "reader" }];
  await assign("asha", each);
  expect(await give()).toHaveProperty("refused");
  await assign("asha", everywhere);
  expect(await give()).toEqual({ ok: null });
  expect(await list()).toMatchObject({ ok: [{ opens: "all" }] });
  await assign("asha", each);
  expect(await list()).toEqual({ ok: [] });
  expect(await end()).toHaveProperty("refused");
  await assign("asha", everywhere);
  expect(await end()).toEqual({ ok: null });
  expect(await list()).toEqual({ ok: [] });
});

it("sends complete records to the save rule while keeping staff attribution and response visibility", async () => {
  const checks: unknown[] = [];
  const { desk, owner, ask } = await linkedDesk(async (request) => {
    checks.push(await request.json());
    return Response.json({ ok: [null] });
  });
  const { record } = await desk.staff("records.open", hidden, owner);
  const result = await ask("records.change", {
    ...hidden,
    version: record.version,
    values: { note: "Edited" },
  });
  expect(result).toMatchObject({ ok: { values: { requestId: null, note: "Edited" } } });
  expect(checks).toMatchObject([
    {
      pressedBy: { id: "asha" },
      input: { entries: [{ before: mixed, entry: { ...mixed, note: "Edited" } }] },
    },
  ]);
});

it("refuses the edited list if staff lose a newly selected link during the save rule", async () => {
  const { desk, owner, ask, assign } = await linkedDesk(async () => {
    await assign("asha", [perth]);
    return Response.json({ ok: [null] });
  });
  const { record } = await desk.staff("records.open", hidden, owner);
  expect(
    await ask("records.change", {
      ...hidden,
      version: record.version,
      values: { requestIds: ["art", "dance", "music"] },
    }),
  ).toMatchObject({ refused: { code: "invalid" } });
  expect(await desk.get("reminders", "late", {}, business)).toMatchObject({
    ...mixed,
    version: record.version,
  });
});

it("publishes complete links to the event and content rule without disclosing them in Studio", async () => {
  const checks: unknown[] = [];
  const { desk, ask } = await linkedDesk(async (request) => {
    checks.push(await request.json());
    return Response.json({ ok: [null] });
  });
  const page = { collection: "pages", id: "front" };
  const { revision } = await desk.staff(
    "content.save_draft",
    { ...page, language: "en", seo: null, revision: null, values: mixed },
    business,
  );
  const result = await ask("content.publish", { ...page, revision, languages: ["en"] });
  expect(result).toHaveProperty("ok.revision");
  expect(JSON.stringify(result)).not.toContain("drama");
  await desk.settle();
  expect(desk.events).toMatchObject([{ name: "content.published", event: { entry: mixed } }]);
  expect(checks).toMatchObject([
    { pressedBy: { id: "asha" }, input: { entries: [{ entry: mixed }] } },
  ]);
});

it("keeps the account's links in access events", async () => {
  const { desk, ask } = await linkedDesk();
  const accountId = await desk.account("jo");
  await desk.people(
    "accounts.update",
    { id: accountId, changes: { requestId: "drama" } },
    business,
  );
  const opens = { requests: "art" };
  expect(await ask("access.give", { accountId, opens, until: null })).toHaveProperty("ok");
  await desk.settle();
  expect(await ask("access.end", { accountId, opens })).toHaveProperty("ok");
  await desk.settle();
  const account = { id: accountId, requestId: "drama" };
  expect(desk.events).toMatchObject([
    { name: "access.started", event: { account } },
    { name: "access.ended", event: { account } },
  ]);
});

it("sends the stored account link to the site when staff invite a person without seeing it", async () => {
  const { desk, definition, assign, ask, signInAs } = await openDesk();
  await desk.release({
    ...definition,
    email: { from: "hello@school.example" },
    accounts: {
      join: "invited",
      signInWith: ["email"],
      fields: { requestId: { ...requestId, optional: true, visitor: "read" } },
    },
    handlers: { ...definition.handlers, events: [{ event: "account.created", name: "Welcome" }] },
  });
  await assign("asha", [perth]);
  await signInAs("asha");
  const { id, version } = await desk.people(
    "accounts.create",
    { person: { name: "Jo", requestId: "drama" }, invite: false },
    business,
  );
  const email = "jo@school.example";
  expect(await ask("accounts.change", { id, version, values: { email } })).toMatchObject({
    ok: { values: { requestId: null } },
  });
  expect(await ask("accounts.invite", { id })).toHaveProperty("ok");
  expect(desk.emails).toMatchObject([{ to: email }]);
  await desk.settle();
  expect(desk.events).toMatchObject([
    { name: "account.created", event: { account: { id, requestId: "drama" } } },
  ]);
});

async function draftWithDeletedTarget(values: Row) {
  const { desk, ask, assign, signInAs } = await linkedDesk();
  await assign("asha", [{ target: null, role: "editor" }]);
  const owner = await signInAs("asha");
  const page = { collection: "pages", id: "front" };
  const draft = { ...page, language: "en", seo: null };
  const { revision } = await desk.staff(
    "content.save_draft",
    { ...draft, revision: null, values },
    owner,
  );
  const target = { collection: "requests", id: "music" };
  const { record } = await desk.staff("records.open", target, owner);
  expect(
    await ask("records.delete", { ...target, version: record.version, forever: false }),
  ).toHaveProperty("ok");
  const save = (values: Row) => ask("content.save_draft", { ...draft, revision, values });
  return { desk, ask, assign, signInAs, owner, page, revision, save };
}

it("lets staff replace a deleted draft link and publish the repaired page", async () => {
  const { desk, ask, owner, page, revision, save } = await draftWithDeletedTarget({
    requestId: "music",
  });
  const publish = (revision: string) =>
    ask("content.publish", { ...page, revision, languages: ["en"] });
  expect(await ask("content.open", page)).toMatchObject({
    ok: { languages: [{ values: { requestId: null } }] },
  });
  expect(await publish(revision)).toHaveProperty("refused");
  expect(await save({ requestId: "missing" })).toHaveProperty("refused");
  expect(await save({ requestId: "art" })).toHaveProperty("ok.revision");
  const { state } = await desk.staff("content.open", page, owner);
  assert(state);
  expect(await publish(state.revision)).toHaveProperty("ok");
  expect(await desk.get("pages", "front", {}, business)).toMatchObject({ requestId: "art" });
});

it("lets staff remove a draft row with a deleted link while preserving a hidden live link", async () => {
  const deleted = { id: "old", requestId: "music", note: "Old" };
  const { ask, assign, page, save } = await draftWithDeletedTarget({
    requestId: "art",
    followUps: [deleted, ...nested],
  });
  await assign("asha", [sydney, perth]);
  const kept = { id: "next", requestId: null, note: "Later" };
  expect(await save({ followUps: [] })).toHaveProperty("refused");
  for (const requestId of ["music", "drama", "missing"]) {
    expect(await save({ followUps: [kept, { id: "new", requestId, note: "New" }] })).toMatchObject({
      refused: { code: "invalid" },
    });
  }
  expect(await save({ followUps: [kept] })).toHaveProperty("ok.revision");
  await assign("asha", everywhere);
  expect(await ask("content.open", page)).toMatchObject({
    ok: {
      languages: [{ values: { followUps: [{ id: "next", requestId: "drama", note: "Later" }] } }],
    },
  });
});

it("drops deleted choices but keeps unassigned choices when a draft list is edited", async () => {
  const { desk, ask, assign, signInAs, page, save } = await draftWithDeletedTarget({
    requestId: "art",
    requestIds: ["music", "drama", "art"],
  });
  await assign("asha", [sydney, perth]);
  expect(await ask("content.open", page)).toMatchObject({
    ok: { languages: [{ values: { requestIds: ["art"] } }] },
  });
  expect(await save({ requestIds: ["dance"] })).toHaveProperty("ok.revision");
  await assign("asha", everywhere);
  const { state } = await desk.staff("content.open", page, await signInAs("asha"));
  assert(state);
  expect(
    await ask("content.publish", { ...page, revision: state.revision, languages: ["en"] }),
  ).toHaveProperty("ok");
  expect(await desk.get("pages", "front", {}, business)).toMatchObject({
    requestIds: ["dance", "drama"],
  });
});

const reminderHistory = {
  cursor: null,
  search: null,
  total: true,
  thing: { kind: "entry", ...visible },
};

it("keeps an unscoped edit without exposing an old inherited name or reference changes", async () => {
  const { desk, ask, owner, assign } = await linkedDesk();
  const { record } = await desk.staff("records.open", visible, owner);
  expect(
    await ask("records.change", {
      ...visible,
      version: record.version,
      values: {
        requestId: "dance",
        requestIds: ["dance"],
        followUps: [{ id: "call", requestId: "dance", note: "Tomorrow" }],
        note: "Posted",
      },
    }),
  ).toHaveProperty("ok");
  await assign("asha", [sydney]);
  const history = await ask("activity.list", reminderHistory);
  expect(history).toMatchObject({
    ok: { total: 1, items: [{ thing: visible, changes: [{ label: "Note", after: "Posted" }] }] },
  });
  expect(JSON.stringify(history)).not.toMatch(/dance|Perth/iu);
  expect(await ask("activity.list", { ...reminderHistory, search: "dance" })).toMatchObject({
    ok: { items: [], total: 0 },
  });
});

it("filters grant links and account field changes independently of the person's history", async () => {
  const { desk, ask, owner, assign } = await linkedDesk();
  const id = await desk.account("jo");
  const { version } = await desk.people("accounts.open", { id }, owner);
  expect(
    await ask("accounts.change", { id, version, values: { requestIds: ["art", "dance"] } }),
  ).toHaveProperty("ok");
  for (const request of ["art", "dance"])
    expect(
      await ask("access.give", { accountId: id, opens: { requests: request }, until: null }),
    ).toEqual({ ok: null });
  await assign("asha", [sydney]);
  const history = await ask("activity.list", {
    cursor: null,
    search: null,
    thing: { kind: "person", collection: null, id },
  });
  expect(history).toMatchObject({
    ok: {
      items: [
        { operation: "access.give", changes: [] },
        { operation: "access.give", changes: [{ entry: { collection: "requests", id: "art" } }] },
        { operation: "accounts.change", changes: [] },
      ],
    },
  });
  expect(JSON.stringify(history)).not.toContain("dance");
});

it("does not reveal a saved title when the site stops using its reference field", async () => {
  const { desk, ask, owner, definition } = await linkedDesk();
  const { record } = await desk.staff("records.open", visible, owner);
  expect(
    await ask("records.change", {
      ...visible,
      version: record.version,
      values: { requestId: "dance", note: "Posted" },
    }),
  ).toHaveProperty("ok");
  await desk.release({
    ...definition,
    collections: {
      ...definition.collections,
      reminders: collection("records", { note: { kind: "text", optional: true } }),
    },
  });
  const history = await ask("activity.list", reminderHistory);
  expect(history).toMatchObject({ ok: { items: [{ thing: visible }] } });
  expect(JSON.stringify(history)).not.toMatch(/dance|Perth/iu);
  expect(await ask("activity.list", { ...reminderHistory, search: "dance" })).toMatchObject({
    ok: { total: 0 },
  });
});

it("withholds inherited names and changes saved before the target had assignments", async () => {
  const { desk, ask, definition, signInAs } = await openDesk();
  const requests = definition.collections["requests"];
  assert.isDefined(requests);
  const records = { ...requests };
  delete records.staffScope;
  const reminders = collection("records", { requestId });
  await desk.release({
    ...definition,
    collections: { ...definition.collections, requests: records, reminders },
  });
  const owner = await signInAs("asha");
  expect(await ask("records.create", { ...visible, values: { requestId: "art" } })).toHaveProperty(
    "ok",
  );
  const {
    record: { version },
  } = await desk.staff("records.open", visible, owner);
  expect(
    await ask("records.change", { ...visible, version, values: { requestId: "drama" } }),
  ).toHaveProperty("ok");
  expect(await ask("activity.list", { ...reminderHistory, search: "drama" })).toMatchObject({
    ok: { total: 1 },
  });
  await desk.release({ ...definition, collections: { ...definition.collections, reminders } });
  expect(await ask("activity.list", { ...reminderHistory, search: "drama" })).toMatchObject({
    ok: { total: 0 },
  });
  const history = await ask("activity.list", reminderHistory);
  expect(history).toMatchObject({
    ok: { total: 2, items: [{ thing: visible, changes: [] }, { thing: visible }] },
  });
  expect(JSON.stringify(history)).not.toMatch(/drama|Melbourne/iu);
});
