import { expect, it } from "vitest";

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
