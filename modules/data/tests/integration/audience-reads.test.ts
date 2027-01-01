import type { Handlers } from "@repo/definition";
import type { Staff } from "@repo/module/runtime";
import { assert, expect, it } from "vitest";

import type { DataInput } from "../../src/contract/index.ts";
import { listForAudience } from "../../src/reading/audience.ts";
import { business, openDesk, perth, sydney } from "../desk.ts";
import { collection, creating, text } from "../site.ts";

const audience = {
  kind: "custom",
  name: "classes",
  label: "Classes",
  needs: "requests.approve",
  input: {},
} as const satisfies NonNullable<Handlers["audiences"]>[number];

const page = {
  collection: "requests",
  language: null,
  include: [],
  withPrivate: false,
  where: {},
  orderBy: [],
  limit: 250,
  isAll: true,
  cursor: null,
} satisfies DataInput<"data.list">;

it("requires read and audience rights on the same branch before filtering, counting and paging", async () => {
  const { desk, ana } = await openDesk();
  const selection = { ...ana, audience, input: {} };
  const where = { or: [{ approved: false }, { branchId: "syd" }] };
  const request = { ...page, where, limit: 1, isAll: false, total: true };
  const first = await desk.during(listForAudience(request, selection), ana);
  expect(first).toMatchObject({ items: [{ id: "music" }], total: 2 });
  assert.isNotNull(first.nextCursor);
  const second = await desk.during(
    listForAudience({ ...request, cursor: first.nextCursor }, selection),
    ana,
  );
  expect(second).toMatchObject({ items: [{ id: "art" }], total: 2, nextCursor: null });
});

it("rechecks assignments on a later all() page even with the earlier staff and cursor", async () => {
  const { desk, ana, assign, addLessons } = await openDesk();
  await addLessons(249);
  const selection = { ...ana, audience, input: {} };
  const first = await desk.during(listForAudience(page, selection), ana);
  expect(first.items).toHaveLength(250);
  assert.isNotNull(first.nextCursor);
  const rest = () =>
    desk.during(listForAudience({ ...page, cursor: first.nextCursor }, selection), ana);
  expect(await rest()).toMatchObject({ items: [{ id: "0001" }], nextCursor: null });
  await assign("ana", [perth]);
  expect(await rest()).toEqual({ items: [], nextCursor: null, total: null });
});

it("limits an all-branches assignment to the branch selected in the input", async () => {
  const { desk, assign, signInAs } = await openDesk();
  await assign("ana", [{ target: null, role: "manager" }]);
  const ana = await signInAs("ana");
  const selected = {
    ...audience,
    input: { branchId: { kind: "reference", to: "branches" } },
  } as const;
  const selection = { ...ana, audience: selected, input: { branchId: "per" } };
  expect(await desk.during(listForAudience(page, selection), ana)).toMatchObject({
    items: [{ id: "dance", branchId: "per" }],
    nextCursor: null,
    total: null,
  });
});

it("applies selected record IDs from nested inputs when site code reads for the initiator", async () => {
  const { desk, ana } = await openDesk();
  const selected = {
    ...audience,
    input: {
      invited: {
        kind: "group",
        fields: { requestIds: { kind: "reference", to: "requests", many: true } },
      },
    },
  } as const;
  const selection = { ...ana, audience: selected, input: { invited: { requestIds: ["art"] } } };
  const caller = {
    ...business,
    initiator: ana.staff,
    pressedBy: { ...ana.staff, press: "classes", button: null },
    onlyReads: true,
  };
  expect(await desk.during(listForAudience(page, selection), caller)).toMatchObject({
    items: [{ id: "art" }],
  });
});

it("refuses to combine permission on one assignment with read on another", async () => {
  const { desk, signInAs, assign, admin } = await openDesk();
  await admin("staff.save_role", {
    id: "coordinator",
    label: "Coordinator",
    can: ["requests.approve"],
  });
  await assign("ana", [{ ...sydney, role: "coordinator" }, perth]);
  const ana = await signInAs("ana");
  const selection = { ...ana, audience, input: {} };
  await expect(desk.during(listForAudience(page, selection), ana)).rejects.toMatchObject({
    code: "not_allowed",
  });
});

async function contacts() {
  const { desk, definition, signInAs } = await openDesk();
  const secret = { kind: "text", private: true } as const;
  await desk.release({
    ...definition,
    collections: {
      ...definition.collections,
      contacts: collection("records", {
        email: { kind: "text", format: "email" },
        hidden: { kind: "text", staff: "hidden" },
        secret,
        link: { kind: "privateLink", path: "/contact/$token" },
        fee: { kind: "money", currency: "GBP" },
        details: { kind: "group", fields: { town: text, secret } },
        requestIds: { kind: "reference", to: "requests", many: true },
      }),
      enquiries: collection("form", { email: { kind: "text", format: "email" }, secret }),
      archive: collection("records", { email: text }, { staff: "hidden" }),
      pages: collection("content", { title: text }),
    },
    roles: {
      ...definition.roles,
      desk: { label: "Desk", can: ["contacts.read", "requests.approve"] },
    },
  });
  await desk.write(
    [
      creating(
        "contacts",
        {
          email: "ana@example.com",
          hidden: "Internal",
          secret: "Private",
          fee: { $money: [500, "GBP"] },
          details: { town: "Sydney", secret: "Private" },
          requestIds: ["art", "dance", "drama"],
        },
        "ana",
      ),
      creating("enquiries", { email: "ben@example.com", secret: "Private" }, "ben"),
    ],
    business,
  );
  const { staff } = await signInAs("ana");
  const read = (
    options: Partial<DataInput<"data.list">> = {},
    who: Staff = staff,
    selector: NonNullable<Handlers["audiences"]>[number] = audience,
  ) =>
    desk.during(
      listForAudience(
        { ...page, collection: "contacts", ...options },
        {
          staff: who,
          audience: selector,
          input: {},
        },
      ),
      { staff: who },
    );
  return { read, staff, signInAs };
}

it("projects staff-visible public fields for the collection form, including nested values", async () => {
  const { read, staff } = await contacts();
  const short = { ...audience, kind: "collection", collection: "contacts", to: "email" } as const;
  const { items } = await read({ where: { email: "ana@example.com" } }, staff, short);
  const [ana] = items;
  expect(ana).toMatchObject({ email: "ana@example.com" });
  expect(ana?.["details"]).toEqual({ town: "Sydney" });
  for (const name of ["hidden", "secret", "link", "fee"]) expect(ana).not.toHaveProperty(name);
  await expect(read({ collection: "requests" }, staff, short)).rejects.toMatchObject({
    code: "not_allowed",
  });
});

it("reads the declared email field on a form without allowing predicates on absent system fields", async () => {
  const { read, signInAs } = await contacts();
  const { staff } = await signInAs("asha");
  const short = { ...audience, kind: "collection", collection: "enquiries", to: "email" } as const;
  const form = (where: DataInput<"data.list">["where"]) =>
    read({ collection: "enquiries", where }, staff, short);
  const { items } = await form({ id: "ben" });
  expect(items).toMatchObject([{ email: "ben@example.com" }]);
  expect(items[0]).not.toHaveProperty("secret");
  for (const field of ["paymentId", "accountId"])
    await expect(form({ [field]: null })).rejects.toMatchObject({ code: "invalid" });
});

it("excludes scoped references from both values and predicates without the audience permission there", async () => {
  const { read } = await contacts();
  expect((await read()).items).toMatchObject([{ requestIds: ["art"] }]);
  expect(
    await read({ where: { requestIds: { has: "dance" } }, isAll: false, limit: 10, total: true }),
  ).toMatchObject({ items: [], total: 0 });
});

it("requires explicit read and audience permissions on visible unscoped records", async () => {
  const { read, signInAs, staff } = await contacts();
  await expect(read({ collection: "notices" })).rejects.toMatchObject({ code: "not_allowed" });
  await expect(read({}, staff, { ...audience, needs: "staff.edit" })).rejects.toMatchObject({
    code: "not_allowed",
  });
  const owner = await signInAs("asha");
  for (const collection of ["archive", "pages"])
    await expect(read({ collection }, owner.staff)).rejects.toMatchObject({ code: "not_allowed" });
  expect((await read({}, owner.staff)).items).toMatchObject([{ fee: { $money: [500, "GBP"] } }]);
});

it("refuses protected filters in every alternative and does not follow references", async () => {
  const { read } = await contacts();
  for (const predicate of [
    { secret: "Private" },
    { hidden: "Internal" },
    { link: "token" },
    { fee: { $money: [500, "GBP"] } },
    { requests: { subject: "Perth dance" } },
  ])
    await expect(read({ where: { or: [{ id: "ana" }, predicate] } })).rejects.toMatchObject({
      code: "invalid",
    });
});

it("refuses list options outside the audience reader", async () => {
  const { read } = await contacts();
  const options: Partial<DataInput<"data.list">>[] = [
    { include: ["requests"] },
    { withPrivate: true },
    { latest: true },
    { select: ["email"] },
    { language: "fr" },
    { currency: "GBP" },
    { fallback: true },
    { orderBy: [["email", "asc"]] },
  ];
  for (const option of options)
    await expect(read(option)).rejects.toMatchObject({ code: "invalid" });
});
