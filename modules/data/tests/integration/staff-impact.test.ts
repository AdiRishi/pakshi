import type { SiteDefinition } from "@repo/definition";
import { scopeImpact, staffModule } from "@repo/staff/runtime";
import { watched } from "@repo/testing/watched-storage";
import { assert, expect, it } from "vitest";

import { openDesk, perth, sydney } from "../desk.ts";
import { collection, openSite, siteOf, text } from "../site.ts";

const branches = collection("records", { name: text });
const branchId = { kind: "reference", to: "branches" } as const;
const requests = collection("records", { branchId }, { staffScope: "branchId" });
const first = siteOf({ branches, requests });

it("starts without grants even when the first collection is protected", async () => {
  const desk = await openSite(first, undefined, [staffModule]);
  expect(await desk.during(scopeImpact(undefined, first))).toEqual({
    changes: [
      {
        kind: "added",
        after: {
          collection: "requests",
          directory: "branches",
          key: "branch_id:reference:branches",
        },
      },
    ],
    people: [],
    reviewRequired: false,
  });
  const offices = collection("records", { name: text });
  const bookings = collection(
    "records",
    { office: { kind: "reference", to: "offices" } },
    { staffScope: "office" },
  );
  const next = siteOf({ ...first.collections, offices, bookings });
  expect(await desk.during(scopeImpact(first, next))).toMatchObject({
    people: [],
    reviewRequired: false,
  });
});

it("requires review even when only All carries over and the new empty collection grants nothing", async () => {
  const { desk, definition, assign } = await openDesk();
  await assign("ana", []);
  await assign("ben", [{ target: null, role: "reader" }]);
  const next = { ...definition, collections: { ...definition.collections, visits: requests } };
  expect(await desk.during(scopeImpact(definition, next))).toMatchObject({
    reviewRequired: true,
    people: [
      {
        id: "ben",
        collections: [
          {
            collection: "visits",
            before: [],
            after: [
              {
                kind: "assignment",
                directory: "branches",
                target: null,
                role: "reader",
                read: false,
                edit: false,
                actions: [],
              },
            ],
          },
        ],
      },
    ],
  });
  assert.isDefined(staffModule.remarks);
  expect(await desk.during(staffModule.remarks(definition, next))).toEqual([
    "The change in record access affects 1 staff member. A staff administrator must review this change.",
  ]);
});

it("projects each branch separately and keeps action requirements on the same role", async () => {
  const { desk, definition, assign } = await openDesk();
  await assign("ben", []);
  const next: SiteDefinition = {
    ...definition,
    roles: {
      ...definition.roles,
      manager: { label: "Reviewer", can: ["requests.approve", "appointments.read"] },
      reader: { label: "Editor", can: ["requests.edit"] },
    },
  };
  const impact = await desk.during(scopeImpact(definition, next));
  expect(impact).toMatchObject({
    changes: [],
    reviewRequired: true,
    people: [
      {
        id: "ana",
        collections: [
          {
            collection: "requests",
            before: [
              { ...perth, read: true, edit: false, actions: [] },
              { ...sydney, read: true, edit: false, actions: ["approve"] },
            ],
            after: [
              { ...perth, read: true, edit: true, actions: [] },
              { ...sydney, read: false, edit: false, actions: [] },
            ],
          },
          {
            collection: "appointments",
            after: [
              { ...perth, read: false },
              { ...sydney, read: true },
            ],
          },
        ],
      },
    ],
  });
});

it("reviews a changed button on unchanged assignments even when a saved role masks the site role", async () => {
  const { desk, definition, admin, assign } = await openDesk();
  await assign("ben", []);
  await admin("staff.save_role", { id: "manager", label: "Custom", can: ["requests.edit"] });
  const renamed: SiteDefinition = {
    ...definition,
    roles: { ...definition.roles, manager: { label: "Renamed", can: ["appointments.read"] } },
  };
  expect(await desk.during(scopeImpact(definition, renamed))).toEqual({
    changes: [],
    people: [],
    reviewRequired: false,
  });
  const next: SiteDefinition = {
    ...renamed,
    handlers: {
      ...renamed.handlers,
      actions: renamed.handlers.actions.map((action) =>
        action.name === "approve" ? { ...action, needs: "requests.edit" } : action,
      ),
    },
  };
  expect(await desk.during(scopeImpact(definition, next))).toMatchObject({
    reviewRequired: true,
    people: [
      {
        id: "ana",
        collections: [
          {
            collection: "requests",
            before: [{ ...perth }, { ...sydney, actions: [] }],
            after: [
              { ...perth, actions: [] },
              { ...sydney, actions: ["approve"] },
            ],
          },
        ],
      },
    ],
  });
});

it("previews retirement of a removed site role instead of granting the starter Manager", async () => {
  const { desk, definition, admin } = await openDesk();
  const next = {
    ...definition,
    roles: Object.fromEntries(
      Object.entries(definition.roles ?? {}).filter(([id]) => id !== "manager"),
    ),
  };
  expect(await desk.during(scopeImpact(definition, next))).toMatchObject({
    reviewRequired: true,
    people: [
      {
        id: "ana",
        collections: [
          { collection: "requests", after: [perth] },
          { collection: "appointments", after: [perth] },
        ],
      },
    ],
  });
  expect((await admin("staff.assignments", { id: "ana" })).assignments).toMatchObject([
    perth,
    sydney,
  ]);
  await desk.release(next);
  expect((await admin("staff.assignments", { id: "ana" })).assignments).toMatchObject([perth]);
});

it("distinguishes restoring site-wide access from retiring the records", async () => {
  const desk = await openSite(first, undefined, [staffModule]);
  await desk.rows(`INSERT INTO staff_users (id, name, email, emailVerified, createdAt, updatedAt, role, getsEmails)
    VALUES ('asha', 'Asha', 'asha@example.com', 1, 0, 0, 'owner', 1)`);
  const ordinary = siteOf({ branches, requests: collection("records", { branchId }) });
  const siteAccess = [{ kind: "site", role: "owner", read: true, edit: true }];
  expect(await desk.during(scopeImpact(first, ordinary))).toMatchObject({
    changes: [{ kind: "removed", retired: false }],
    reviewRequired: true,
    people: [
      { id: "asha", collections: [{ collection: "requests", before: [], after: siteAccess }] },
    ],
  });
  expect(await desk.during(scopeImpact(ordinary, first))).toMatchObject({
    reviewRequired: true,
    people: [
      { id: "asha", collections: [{ collection: "requests", before: siteAccess, after: [] }] },
    ],
  });
  for (const next of [
    siteOf({ branches }),
    siteOf({ branches, requests: collection("content", { title: text }) }),
  ]) {
    expect(await desk.during(scopeImpact(first, next))).toMatchObject({
      changes: [{ kind: "removed", retired: true }],
      reviewRequired: true,
      people: [],
    });
  }
});

it("keeps a stored rename and prepares it without scanning the protected records", async () => {
  let reads = 0;
  const { desk, definition, addLessons } = await openDesk((storage) =>
    watched(storage, {
      after({ rowsRead }) {
        reads += rowsRead;
      },
    }),
  );
  await addLessons(2000);
  const renamed = collection(
    "records",
    { officeId: { ...branchId, renamedFrom: "branchId" } },
    { staffScope: "officeId", label: "Visits" },
  );
  const next = { ...definition, collections: { ...definition.collections, appointments: renamed } };
  reads = 0;
  expect(await desk.during(scopeImpact(definition, next))).toEqual({
    changes: [],
    reviewRequired: false,
    people: [],
  });
  await desk.prepareRelease(next);
  expect(reads).toBeLessThan(2000);
});

it("reviews an assignment when its collection changes reference and drops it for a new directory", async () => {
  const { desk, definition, assign } = await openDesk();
  await assign("ben", []);
  const move = (directory: string) => ({
    ...definition,
    collections: {
      ...definition.collections,
      offices: branches,
      appointments: collection(
        "records",
        { destination: { kind: "reference", to: directory } },
        { staffScope: "destination" },
      ),
    },
  });
  for (const [directory, after] of [
    ["branches", [perth, sydney]],
    ["offices", []],
  ] as const) {
    expect(await desk.during(scopeImpact(definition, move(directory)))).toMatchObject({
      reviewRequired: true,
      changes: [{ kind: "changed", before: { directory: "branches" }, after: { directory } }],
      people: [
        {
          id: "ana",
          collections: [{ collection: "appointments", before: [perth, sydney], after }],
        },
      ],
    });
  }
});
