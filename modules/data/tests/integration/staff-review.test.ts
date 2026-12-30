import { activateRelease, whenLiveOf } from "@repo/kernel";
import { Database, releaseIdentity } from "@repo/module/runtime";
import { team } from "@repo/staff/contract";
import { checkActiveScopes, checkScopeReview, staffModule } from "@repo/staff/runtime";
import { watched } from "@repo/testing/watched-storage";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { checkReleaseData } from "../../src/runtime.ts";
import { business, openDesk, perth, sydney } from "../desk.ts";
import { collection, openSite, siteOf, text } from "../site.ts";

const reviewAnswer = Schema.decodeUnknownSync(
  Schema.Struct({ ok: team.operations.scope_review.output }),
);
const refused = (code: string) => ({ refused: { code } });

async function reviewing(storage?: Parameters<typeof openDesk>[0]) {
  const site = await openDesk(storage);
  const { desk, definition, developerSession } = site;
  const { ask } = await developerSession();
  const next = {
    ...definition,
    collections: {
      ...definition.collections,
      visits: collection(
        "records",
        { branch: { kind: "reference", to: "branches" } },
        { staffScope: "branch" },
      ),
    },
  };
  const release = await desk.prepareRelease(next);
  const review = async (number = release) =>
    reviewAnswer(await ask("staff.scope_review", { release: number })).ok;
  const approve = ({ release, revision }: Awaited<ReturnType<typeof review>>) =>
    ask("staff.approve_scope", { release, revision });
  const probe = (number = release, runtime: string | null = "test") =>
    desk.during(checkScopeReview(runtime), { ...business, release: number });
  return { ...site, owner: ask, next, release, review, approve, probe };
}

it("allows ordinary releases and a new empty directory without inventing an owner grant", async () => {
  const ordinary = siteOf({ branches: collection("records", { name: text }) });
  const desk = await openSite(ordinary, undefined, [staffModule]);
  const release = await desk.prepareRelease(ordinary);
  await desk.during(checkScopeReview(null), { ...business, release });
  const next = siteOf({
    ...ordinary.collections,
    visits: collection(
      "records",
      { branch: { kind: "reference", to: "branches" } },
      { staffScope: "branch" },
    ),
  });
  const scoped = await desk.prepareRelease(next);
  await desk.during(checkScopeReview("test"), { ...business, release: scoped });
  await desk.activate(scoped);
  await expect(desk.during(checkActiveScopes(next))).resolves.toBeUndefined();
});

it("shows each member's inherited access, logs approval and leaves the live release alone", async () => {
  const { assign, desk, owner, review, approve, probe, release } = await reviewing();
  await assign("ben", [{ role: "reader", target: null }]);
  const shown = await review();
  expect(shown).toMatchObject({
    release,
    live: 1,
    runtime: "test",
    reviewRequired: true,
    approved: false,
    changes: [
      {
        change: { kind: "added", after: { collection: "visits" } },
        total: 0,
        missing: 0,
        moved: 0,
      },
    ],
    people: [
      {
        id: "ana",
        name: "Ana",
        collections: [
          {
            collection: "visits",
            before: [],
            after: [
              { kind: "assignment", directory: "branches", ...perth },
              { kind: "assignment", directory: "branches", ...sydney },
            ],
          },
        ],
      },
      {
        id: "ben",
        name: "Ben",
        collections: [{ after: [{ target: null, role: "reader", read: false }] }],
      },
    ],
    targets: expect.arrayContaining([
      { collection: "branches", id: "syd", title: "Sydney" },
      { collection: "branches", id: "per", title: "Perth" },
    ]),
  });
  await expect(probe()).rejects.toThrow(/release 2.*Studio/u);
  expect(await approve(shown)).toEqual({ ok: null });
  expect(await approve(shown)).toEqual({ ok: null });
  expect((await review()).approved).toBe(true);
  expect(await desk.during(releaseIdentity("live"))).toMatchObject({ number: 1 });
  expect(await owner("activity.list", { search: null, cursor: null })).toMatchObject({
    ok: {
      items: [
        {
          operation: "staff.approve_scope",
          by: { name: "Developer" },
          thing: { kind: "scope", name: "release 2" },
          changes: [{ before: false, after: true }],
        },
      ],
    },
  });
});

it("refuses non-owners, role preview, direct module requests and missing candidates", async () => {
  const { owner, ask, admin, release, review } = await reviewing();
  const { revision } = await review();
  for (const [call, input] of [
    ["staff.scope_review", { release }],
    ["staff.approve_scope", { release, revision }],
  ] as const) {
    expect(await ask(call, input)).toMatchObject(refused("not_allowed"));
    expect(await owner(call, input, "owner")).toMatchObject(refused("not_allowed"));
  }
  await expect(admin("staff.scope_review", { release })).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(await owner("staff.scope_review", { release: 1234 })).toMatchObject(refused("not_found"));
  expect((await review()).approved).toBe(false);
});

it("retains approval on identical retries and developer sign-in, never for another Runtime or definition", async () => {
  const { desk, next, release, review, approve, probe, developerSession } = await reviewing();
  const shown = await review();
  const retry = await desk.prepareRelease(next);
  expect(await approve({ ...shown, release: retry })).toMatchObject(refused("condition"));
  expect(await approve(shown)).toEqual({ ok: null });
  await developerSession();
  await probe(retry);
  expect((await review(retry)).approved).toBe(true);
  await expect(probe(release, null)).rejects.toMatchObject({ code: "condition" });
  await expect(probe(release, "another")).rejects.toMatchObject({ code: "condition" });
  const other = await desk.prepareRelease({ ...next, name: "Rebuilt" });
  await expect(probe(other)).rejects.toMatchObject({ code: "condition" });
  await desk.rows(
    "UPDATE pakshi_releases SET prepared_at = prepared_at + 1 WHERE number = ?",
    release,
  );
  expect(await approve(shown)).toMatchObject(refused("condition"));
});

it("keeps approval across a live refresh and discards it when the baseline changes", async () => {
  const { desk, definition, approve, review, probe } = await reviewing();
  expect(await approve(await review())).toEqual({ ok: null });
  await desk.activate(1);
  await probe();
  const ordinary = await desk.prepareRelease({ ...definition, name: "New name" });
  const unchanged = await review(ordinary);
  expect(unchanged).toMatchObject({ reviewRequired: false, changes: [], people: [] });
  await probe(ordinary);
  await desk.activate(ordinary);
  await expect(probe()).rejects.toMatchObject({ code: "condition" });
});

it("refuses to treat an unreadable live release as a fresh site", async () => {
  const { desk, approve, review, probe } = await reviewing();
  expect(await approve(await review())).toEqual({ ok: null });
  await desk.rows("UPDATE pakshi_releases SET definition = '{}' WHERE number = 1");
  await expect(probe()).rejects.toThrow(/cannot verify/u);
});

it("invalidates an approval on a role edit even when the assigned rights remain the same", async () => {
  const { admin, approve, review, probe } = await reviewing();
  expect(await approve(await review())).toEqual({ ok: null });
  await admin("staff.save_role", { id: "reader", label: "Reader", can: ["requests.read"] });
  await expect(probe()).rejects.toMatchObject({ code: "condition" });
});

it("refuses a new review when an inherited grant points to an unavailable branch", async () => {
  const { desk, owner, release, review, approve, probe } = await reviewing();
  expect(await approve(await review())).toEqual({ ok: null });
  await desk.rows(
    "UPDATE records_branches SET held_until = 1, held_by = 'me', payment_id = 'one' WHERE id = 'syd'",
  );
  await expect(probe()).rejects.toThrow(/assigned record/u);
  expect(await owner("staff.scope_review", { release })).toMatchObject(refused("invalid"));
});

it("lets an owner retire a grant even when its branch is no longer available", async () => {
  const { desk, definition, review, approve, probe } = await reviewing();
  const release = await desk.prepareRelease({
    ...definition,
    roles: { reader: { label: "Reader", can: ["requests.read"] } },
  });
  await desk.rows(
    "UPDATE records_branches SET held_until = 1, held_by = 'me', payment_id = 'one' WHERE id = 'syd'",
  );
  const shown = await review(release);
  expect(shown.people).toContainEqual(
    expect.objectContaining({
      id: "ana",
      collections: expect.arrayContaining([
        expect.objectContaining({
          collection: "requests",
          before: [expect.objectContaining(perth), expect.objectContaining(sydney)],
          after: [expect.objectContaining(perth)],
        }),
      ]),
    }),
  );
  expect(await approve(shown)).toEqual({ ok: null });
  await probe(release);
});

it("rechecks grants and the reviewer's actual owner role", async () => {
  const { desk, assign, review, approve, probe } = await reviewing();
  const shown = await review();
  await assign("ana", [sydney]);
  expect(await approve(shown)).toMatchObject(refused("condition"));
  expect(await approve(await review())).toEqual({ ok: null });
  await probe();
  await desk.rows("UPDATE staff_users SET role = 'desk' WHERE id = 'developer'");
  await expect(probe()).rejects.toMatchObject({ code: "condition" });
});

it("refuses stale membership even when the number of records stays the same", async () => {
  const { desk, definition, review, approve, probe } = await reviewing();
  const removal = {
    ...definition,
    collections: {
      ...definition.collections,
      requests: collection("records", {
        branchId: { kind: "reference", to: "branches" },
        subject: text,
      }),
    },
  };
  const release = await desk.prepareRelease(removal);
  const shown = await review(release);
  expect(shown.changes).toMatchObject([{ change: { kind: "removed", retired: false }, total: 4 }]);
  expect(await approve(shown)).toEqual({ ok: null });
  await probe(release);
  await desk.rows(`UPDATE records_requests SET "branch_id:reference:branches" =
    CASE id WHEN 'art' THEN 'per' ELSE 'syd' END WHERE id IN ('art', 'dance')`);
  await expect(probe(release)).rejects.toMatchObject({ code: "condition" });
  expect(await approve(shown)).toMatchObject(refused("condition"));
});

it("rolls back the switch and preserves approval when a switch write changes membership or demotes the approver", async () => {
  const { desk, definition, review, approve, probe, admin } = await reviewing();
  const next = {
    ...definition,
    collections: { branches: collection("records", { name: text }) },
    handlers: { ...definition.handlers, actions: [] },
    roles: {},
  };
  const release = await desk.prepareRelease(next);
  const before = await admin("staff.assignments", { id: "ana" });
  expect(await approve(await review(release))).toEqual({ ok: null });
  const activate = (change?: "move" | "demote") =>
    desk.during(
      checkReleaseData(
        Effect.gen(function* () {
          const { commit } = yield* checkScopeReview("test");
          const { sql } = yield* Database;
          const save = yield* whenLiveOf([staffModule]).save(definition);
          if (change === "demote")
            save.push(sql`UPDATE staff_users SET role = 'desk' WHERE id = 'developer'`);
          if (change === "move")
            save.push(
              sql`UPDATE records_requests SET "branch_id:reference:branches" = 'per' WHERE id = 'art'`,
            );
          yield* activateRelease(release, save);
          yield* commit;
        }).pipe(Effect.catchTag("SqlError", Effect.die)),
      ),
      { ...business, release },
    );
  await expect(activate("demote")).rejects.toMatchObject({ code: "condition" });
  await expect(activate("move")).rejects.toMatchObject({ code: "condition" });
  expect(await desk.during(releaseIdentity("live"))).toMatchObject({ number: 1 });
  expect(await admin("staff.assignments", { id: "ana" })).toEqual(before);
  await desk.during(checkActiveScopes(definition));
  await probe(release);
  await activate();
  await desk.during(checkActiveScopes(next));
  expect(await desk.during(releaseIdentity("live"))).toMatchObject({ number: release });
  expect(await admin("staff.assignments", { id: "ana" }, { release })).toMatchObject({
    assignments: [],
  });
});

it("rejects disagreement between the live definition and saved restrictions", async () => {
  const { desk, owner, probe, release } = await reviewing();
  await desk.rows("DELETE FROM staff_active_scopes WHERE collection = 'requests'");
  await expect(probe()).rejects.toThrow(/stored staff restrictions/u);
  expect(await owner("staff.scope_review", { release })).toMatchObject(refused("condition"));
});

it("checks a role-only change without rescanning the reviewed records", async () => {
  let reads = 0;
  const { desk, definition, review, approve, probe, addLessons } = await reviewing((storage) =>
    watched(storage, {
      after({ rowsRead }) {
        reads += rowsRead;
      },
    }),
  );
  await addLessons(2000);
  const release = await desk.prepareRelease({
    ...definition,
    roles: {
      ...definition.roles,
      reader: { label: "Reader", can: ["requests.edit"] },
    },
  });
  reads = 0;
  const shown = await review(release);
  expect(shown).toMatchObject({ reviewRequired: true, changes: [] });
  expect(await approve(shown)).toEqual({ ok: null });
  await probe(release);
  expect(reads).toBeLessThan(2000);
});
