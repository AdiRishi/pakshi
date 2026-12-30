import * as Schema from "effect/Schema";
import { assert, expect, it, vi } from "vitest";

import { asked, business, openDesk, perth } from "../desk.ts";
import { collection, openSite, siteOf, text } from "../site.ts";

it("keeps each answer in its own column when questions share a label", async () => {
  const registration = collection(
    "form",
    {
      email: text,
      notes: { kind: "text", staff: "hidden" },
      contact: { kind: "text", label: "Name (2)" },
    },
    { staffQuestions: true },
  );
  const site = await openSite(siteOf({ registration }));
  const form = { collection: "registration" };
  const questions = ["student", "parent"].map((id) => ({
    id,
    field: { kind: "text" as const, label: "Name", optional: true },
  }));
  const { revision } = await site.staff("records.save_questions", {
    ...form,
    questions,
    revision: null,
  });
  const { submit } = site;
  const common = {
    notes: "Staff cannot see this",
    contact: "Pat",
    "pakshi.question-revision": revision,
  };
  const full = await submit("registration", {
    ...common,
    email: "a@example.org",
    "answers.student": "Rowan",
    "answers.parent": "Blair",
  });
  expect(full.status).toBe(200);
  const partial = await submit("registration", {
    ...common,
    email: "b@example.org",
    "answers.parent": "Lee",
  });
  expect(partial.status).toBe(200);

  for (const direction of ["asc", "desc"] as const) {
    const { csv } = await site.staff("records.export", {
      ...form,
      show: "all",
      search: null,
      where: {},
      orderBy: [["email", direction]],
    });
    const [headers, ...rows] = csv.trimEnd().split("\r\n");
    expect(headers).toBe("\uFEFFSent,Email,Name (2),Name,Name (3)");
    expect(
      (direction === "asc" ? rows : rows.toReversed()).map((row) => row.split(",").slice(1)),
    ).toEqual([
      ["a@example.org", "Pat", "Rowan", "Blair"],
      ["b@example.org", "Pat", "", "Lee"],
    ]);
  }
});

it("exports every visible field under a distinct heading without renaming literal suffixes", async () => {
  const name = { kind: "text", label: "Name" } as const;
  const site = await openSite(
    siteOf({
      students: collection("records", {
        student: name,
        note: { ...name, staff: "hidden" },
        parent: name,
        contact: { ...name, label: "Name (2)" },
      }),
    }),
  );
  await site.create("students", {
    student: "Rowan",
    parent: "Blair",
    contact: "Pat",
    note: "confidential",
  });
  const { csv } = await site.staff("records.export", {
    collection: "students",
    show: "all",
    search: null,
    where: {},
    orderBy: [],
  });
  const [headings, row] = csv.trimEnd().split("\r\n");
  expect(headings).toBe("\uFEFFCreated,Name,Name (3),Name (2)");
  expect(row?.split(",").slice(1)).toEqual(["Rowan", "Blair", "Pat"]);
});

const readSheet = Schema.decodeUnknownSync(
  Schema.Struct({ ok: Schema.Struct({ csv: Schema.String }) }),
);

async function classes(extra: number) {
  const session = await openDesk();
  const { desk, ask } = session;
  if (extra) await session.addLessons(extra);
  const download = () => ask("records.export", asked);
  const subjects = async () => {
    const {
      ok: { csv },
    } = readSheet(await download());
    return csv
      .trimEnd()
      .split("\r\n")
      .slice(1)
      .map((row) => row.split(",")[1]);
  };
  const confirm = () => desk.rows("UPDATE staff_sessions SET forDeveloper = 1");
  return { ...session, download, subjects, confirm };
}

it("exports all 1,001 assigned requests after confirmation and only Perth after revocation", async () => {
  const { download, subjects, confirm, assign } = await classes(998);
  expect(await download()).toMatchObject({ refused: { code: "second_step" } });
  await confirm();
  expect(await subjects()).toEqual([
    "Sydney music",
    "Perth dance",
    "Sydney art",
    ...Array.from({ length: 998 }, (_, i) => "Lesson " + String(998 - i).padStart(4, "0")),
  ]);
  await assign("ana", [perth]);
  expect(await subjects()).toEqual(["Perth dance"]);
  await assign("ana", []);
  expect(await download()).toMatchObject({ refused: { code: "not_allowed" } });
});

it("counts only assigned rows towards the 10,000 record limit", async () => {
  const { confirm, subjects, assign, download } = await classes(9997);
  await confirm();
  expect(await subjects()).toHaveLength(10_000);
  await assign("ana", [{ target: null, role: "reader" }]);
  expect(await download()).toMatchObject({ refused: { code: "too_many" } });
});

it.each([
  { when: "between pages", extra: 998 },
  { when: "after the last page", extra: 0 },
])("cancels the entire export on revocation $when", async ({ extra }) => {
  const { confirm, download, assign, subjects } = await classes(extra);
  await confirm();
  const pause = vi.spyOn(scheduler, "wait").mockImplementationOnce(async () => {
    await assign("ana", [perth]);
  });
  try {
    const result = await download();
    assert("refused" in result);
    expect(result.refused.code).toBe("condition");
  } finally {
    pause.mockRestore();
  }
  expect(await subjects()).toEqual(["Perth dance"]);
});

it("withholds a CSV when a request moves after selection", async () => {
  const { desk, download, subjects } = await classes(0);
  const pause = vi.spyOn(scheduler, "wait").mockImplementationOnce(async () => {
    await desk.write(
      [
        {
          change: "update",
          collection: "requests",
          id: "dance",
          if: null,
          values: { branchId: "mel" },
        },
      ],
      business,
    );
  });
  try {
    expect(await download()).toMatchObject({ refused: { code: "condition" } });
  } finally {
    pause.mockRestore();
  }
  expect(await subjects()).toEqual(["Sydney music", "Sydney art"]);
});
