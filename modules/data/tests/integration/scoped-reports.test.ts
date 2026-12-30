import { PressedBySchema } from "@repo/definition/schema";
import { dispatcherOf } from "@repo/module/host";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

import type { DataInput } from "../../src/contract/index.ts";
import { actionCaller, dataModule } from "../../src/runtime.ts";
import { business, openDesk, perth, sydney, withoutScope } from "../desk.ts";
import { creating, text } from "../site.ts";

const readRequest = Schema.decodeUnknownSync(
  Schema.Struct({ handler: Schema.String, pressedBy: PressedBySchema }),
);
const readPage = Schema.decodeUnknownSync(
  Schema.Struct({
    items: Schema.Array(Schema.Struct({ subject: Schema.String })),
    nextCursor: Schema.NullOr(Schema.String),
  }),
);
const readTotals = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ sum: Schema.Finite })));
const { run } = dispatcherOf([], dataModule.operations);
const report = { name: "classes" };
const tile = { name: "places" };
const collection = "requests";
const where = { approved: false };
const denied = { refused: { code: "not_allowed" } };

async function school() {
  let beforeReply: (() => Promise<void>) | undefined;
  let destination = { collection, where: {} };
  const session = await openDesk(undefined, undefined, async (request) => {
    const { pressedBy, handler } = readRequest(await request.json());
    const read = <Name extends "data.tally" | "data.list" | "data.count">(
      operation: Name,
      input: DataInput<Name>,
    ) =>
      desk.during(
        run(operation, input).pipe(
          Effect.provideServiceEffect(Call, actionCaller(operation, true)),
        ),
        { ...business, pressedBy },
      );
    const options = { collection, language: null, withPrivate: false };
    if (handler === "check:requests") {
      const branches = await read("data.count", {
        collection: "branches",
        language: null,
        where: { name: "Perth" },
      });
      const requests = await read("data.count", { collection, language: null, where: {} });
      const verdict =
        branches !== 1
          ? { refused: "The Perth branch is unavailable." }
          : requests !== 2
            ? { refused: "Unexpected request access." }
            : null;
      return Response.json({ ok: [verdict] });
    }
    if (handler === "tile:directories" || handler === "report:directories") {
      const value = await read("data.count", { collection: "branches", language: null, where: {} });
      return Response.json({
        ok: handler === "tile:directories" ? { value, to: null } : [{ count: value }],
      });
    }
    if (handler === "tile:places") {
      const [total] = readTotals(
        await read("data.tally", { ...options, where, by: [], sum: "seats" }),
      );
      await beforeReply?.();
      return Response.json({ ok: { value: total?.sum, to: destination } });
    }
    const rows = [];
    let cursor: string | null = null;
    do {
      const page = readPage(
        await read("data.list", {
          ...options,
          where: {},
          orderBy: [],
          include: [],
          select: ["subject"],
          limit: 100,
          cursor,
        }),
      );
      rows.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor !== null);
    await beforeReply?.();
    return Response.json({ ok: rows });
  });
  const { desk, definition } = session;
  const schoolSite: typeof definition = {
    ...definition,
    handlers: {
      ...definition.handlers,
      checks: [collection],
      reports: [
        { ...report, label: "Classes", needs: "any staff", columns: { subject: text } },
        {
          name: "directories",
          label: "Branches",
          needs: "any staff",
          columns: { count: { kind: "number" } },
        },
      ],
      tiles: [
        { ...tile, label: "Places", needs: "any staff" },
        { name: "directories", label: "Branches", needs: "any staff" },
      ],
    },
  };
  await desk.release(schoolSite);
  return {
    ...session,
    definition: schoolSite,
    beforeReply: (work: () => Promise<void>) => {
      beforeReply = work;
    },
    link: (to: typeof destination) => {
      destination = to;
    },
  };
}

it("reruns the report, download and tile with the current member's assignments", async () => {
  const { ask, assign, signInAs, link } = await school();
  expect(await ask("reports.run", report)).toEqual({
    ok: {
      rows: [{ subject: "Sydney music" }, { subject: "Perth dance" }, { subject: "Sydney art" }],
      isCut: false,
      titles: [],
    },
  });
  expect(await ask("tiles.run", tile)).toEqual({ ok: { value: 3, to: { collection, where: {} } } });
  await assign("ana", [perth]);
  expect(await ask("reports.export", report)).toMatchObject({
    ok: { csv: "\uFEFFSubject\r\nPerth dance\r\n" },
  });
  link({ collection, where: { branchId: "syd" } });
  expect(await ask("tiles.run", tile)).toEqual({ ok: { value: 2, to: null } });
  await signInAs("ben");
  expect(await ask("tiles.run", tile)).toEqual({ ok: { value: 6, to: null } });
  await signInAs("asha");
  expect(await ask("reports.run", report)).toMatchObject({ ok: { rows: [] } });
  expect(await ask("tiles.run", tile)).toEqual({ ok: { value: 0, to: null } });
  await assign("asha", [sydney, perth]);
  expect(await ask("reports.run", report, "reader")).toMatchObject(denied);
});

it.each(["reports.run", "reports.export", "tiles.run"])(
  "discards %s if the member loses access after the site reads the rows",
  async (operation) => {
    const { ask, assign, beforeReply } = await school();
    beforeReply(() => assign("ana", [perth]));
    expect(await ask(operation, operation === "tiles.run" ? tile : report)).toMatchObject({
      refused: { code: "condition" },
    });
  },
);

it("discards a report when a request moves through a renamed branch field", async () => {
  const { ask, desk, definition, beforeReply } = await school();
  const requests = definition.collections.requests;
  assert(requests);
  const { branchId, ...rest } = requests.fields;
  assert(branchId?.kind === "reference");
  await desk.release({
    ...definition,
    collections: {
      ...definition.collections,
      requests: {
        ...requests,
        fields: { ...rest, officeId: { ...branchId, renamedFrom: "branchId" } },
        staffScope: "officeId",
      },
    },
  });
  beforeReply(async () => {
    await desk.write(
      [{ change: "update", collection, id: "dance", if: null, values: { officeId: "mel" } }],
      business,
    );
  });
  expect(await ask("reports.run", report)).toMatchObject({ refused: { code: "condition" } });
});

it("limits the display to 1,000 assigned rows and checks the second step for the full CSV", async () => {
  const { desk, ask, assign, addLessons } = await school();
  await addLessons(998);
  const displayed = await ask("reports.run", report);
  assert("ok" in displayed);
  expect(displayed.ok).toHaveProperty("isCut", true);
  expect(displayed.ok).toHaveProperty("rows.length", 1000);
  expect(await ask("reports.export", report)).toMatchObject({ refused: { code: "second_step" } });
  await desk.rows("UPDATE staff_sessions SET forDeveloper = 1");
  const file = await ask("reports.export", report);
  assert("ok" in file);
  const { csv } = Schema.decodeUnknownSync(Schema.Struct({ csv: Schema.String }))(file.ok);
  expect(csv.trimEnd().split("\r\n")).toEqual([
    "\uFEFFSubject",
    "Sydney music",
    "Perth dance",
    "Sydney art",
    ...Array.from({ length: 998 }, (_, i) => "Lesson " + String(998 - i).padStart(4, "0")),
  ]);
  await assign("ana", [perth]);
  expect(await ask("reports.run", report)).toMatchObject({
    ok: { isCut: false, rows: [{ subject: "Perth dance" }] },
  });
});

it("never reports global availability to a partial reader or frees places taken outside their branches", async () => {
  const { desk, definition, signInAs, assign } = await openDesk();
  const requests = definition.collections.requests;
  assert(requests);
  await desk.release({
    ...definition,
    collections: {
      ...definition.collections,
      requests: { ...requests, capacity: [{ max: 4 }] },
    },
  });
  await expect(desk.left(collection, {}, await signInAs("ana"))).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(await desk.left(collection, {}, business)).toBe(0);
  await expect(
    desk.write([creating(collection, { branchId: "syd", subject: "Extra", seats: 1 })], business),
  ).rejects.toMatchObject({ code: "full" });
  await assign("ana", [{ target: null, role: "reader" }]);
  expect(await desk.left(collection, {}, await signInAs("ana"))).toBe(0);
});

it("checks the assigned branch for capacity without estimating a shared limit from a subset", async () => {
  const { desk, definition, signInAs } = await openDesk();
  const requests = definition.collections.requests;
  assert(requests);
  await desk.release({
    ...definition,
    collections: {
      ...definition.collections,
      requests: { ...requests, capacity: [{ max: 5, per: ["branchId"] }] },
    },
  });
  const ana = await signInAs("ana");
  expect(await desk.left(collection, { branchId: "syd" }, ana)).toBe(3);
  await expect(desk.left(collection, { branchId: "mel" }, ana)).rejects.toMatchObject({
    code: "not_allowed",
  });
  const places = [{ branchId: "mel" }, { branchId: "syd" }];
  expect(await desk.call("data.left_many", { collection, places }, ana)).toMatchObject([
    { code: "not_allowed" },
    3,
  ]);
  expect(await desk.left(collection, { branchId: "mel" }, business)).toBe(4);
});

it("refuses report rows and downloads that depend on a hidden reference or file", async () => {
  let requestId = "art";
  const { desk, definition, ask, assign } = await openDesk(undefined, undefined, async () =>
    Response.json({ ok: [{ requestId, photo }] }),
  );
  const photo = { $image: { id: await desk.saveImage("costume.png"), alt: "Costume" } };
  const columns = {
    requestId: { kind: "reference", to: collection },
    photo: { kind: "image" },
  } as const;
  await desk.release({
    ...definition,
    handlers: {
      ...definition.handlers,
      reports: [{ ...report, label: "Classes", needs: "any staff", columns }],
    },
  });
  await desk.write(
    [{ change: "update", collection, id: "dance", if: null, values: { photo } }],
    business,
  );
  expect(await ask("reports.run", report)).toMatchObject({
    ok: {
      rows: [{ requestId: "art", photo: { $image: { url: expect.any(String) } } }],
      titles: [{ id: "art", title: "Sydney art" }],
    },
  });
  expect(await ask("reports.export", report)).toMatchObject({
    ok: { csv: expect.stringContaining("Sydney art,costume.png") },
  });
  requestId = "drama";
  for (const call of ["reports.run", "reports.export"])
    expect(await ask(call, report)).toMatchObject(denied);
  requestId = "art";
  await assign("ana", [sydney]);
  for (const call of ["reports.run", "reports.export"])
    expect(await ask(call, report)).toMatchObject(denied);
});

it("lets the save check read Perth while limiting requests to the editor's assignments", async () => {
  const { ask, desk, signInAs } = await school();
  const ben = await signInAs("ben");
  const target = { collection, id: "dance" };
  const { record } = await desk.staff("records.open", target, ben);
  expect(
    await ask("records.change", { ...target, version: record.version, values: { seats: 7 } }),
  ).toMatchObject({ ok: { values: { seats: 7 } } });
});

it("keeps directory counts out of reports, downloads and tiles without directory access", async () => {
  const { ask, signInAs } = await school();
  const directories = { name: "directories" };
  expect(await ask("tiles.run", directories)).toMatchObject({ ok: { value: 0 } });
  expect(await ask("reports.run", directories)).toMatchObject({ ok: { rows: [{ count: 0 }] } });
  expect(await ask("reports.export", directories)).toMatchObject({
    ok: { csv: "\uFEFFCount\r\n0\r\n" },
  });
  await signInAs("asha");
  expect(await ask("tiles.run", directories)).toMatchObject({ ok: { value: 3 } });
  expect(await ask("reports.run", directories)).toMatchObject({ ok: { rows: [{ count: 3 }] } });
  expect(await ask("reports.export", directories)).toMatchObject({
    ok: { csv: "\uFEFFCount\r\n3\r\n" },
  });
});

it("cancels the result when another member takes over the session", async () => {
  const { ask, signInAs, beforeReply } = await school();
  beforeReply(async () => {
    await signInAs("ben");
  });
  expect(await ask("reports.export", report)).toMatchObject({ refused: { code: "condition" } });
});

it("shows labels from different assigned collections and refuses an unassigned label", async () => {
  const rows = [{ branchId: "syd" }, { branchId: "per" }];
  const { desk, definition, ask, admin, assign } = await openDesk(undefined, undefined, async () =>
    Response.json({ ok: rows }),
  );
  const columns = { branchId: { kind: "reference", to: "branches", label: "Branch" } } as const;
  await desk.release({
    ...definition,
    handlers: {
      ...definition.handlers,
      reports: [{ ...report, label: "Classes", needs: "any staff", columns }],
    },
  });
  await admin("staff.save_role", {
    id: "scheduler",
    label: "Scheduler",
    can: ["appointments.read"],
  });
  await assign("ana", [sydney, { ...perth, role: "scheduler" }]);
  expect(await ask("reports.run", report)).toMatchObject({
    ok: {
      rows,
      titles: expect.arrayContaining([
        { collection: "branches", id: "syd", title: "Sydney" },
        { collection: "branches", id: "per", title: "Perth" },
      ]),
    },
  });
  expect(await ask("reports.export", report)).toMatchObject({
    ok: { csv: "\uFEFFBranch\r\nSydney\r\nPerth\r\n" },
  });
  rows.push({ branchId: "mel" });
  expect(await ask("reports.run", report)).toMatchObject(denied);
  expect(await ask("reports.export", report)).toMatchObject(denied);
});

it.each(["reports.run", "reports.export", "tiles.run"])(
  "discards %s when the first restriction goes live while the site is answering",
  async (operation) => {
    const { ask, desk, definition, beforeReply, signInAs } = await school();
    await desk.release(withoutScope(definition));
    await signInAs("asha");
    const me = await ask("staff.me", {});
    expect(me).toHaveProperty("ok");
    expect(me).not.toHaveProperty("ok.accessRevision");
    const next = await desk.prepareRelease(definition);
    beforeReply(() => desk.activate(next));
    expect(await ask(operation, operation === "tiles.run" ? tile : report)).toMatchObject({
      refused: { code: "condition" },
    });
  },
);
