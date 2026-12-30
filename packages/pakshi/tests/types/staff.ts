import { defineSite, field, records } from "pakshi";
import type { TestSite } from "pakshi/testing";

const definition = {
  name: "Ceramics school",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {
    attendance: records({ staff: "read", fields: { present: field.boolean() } }),
    journals: records({ staff: "hidden", fields: { note: field.text() } }),
  },
} as const;
const school = defineSite(definition);

const mark = {
  label: "Mark present",
  needs: "attendance.edit",
  run: () => "Present",
} as const;
school.action("attendance", "mark", mark);
// @ts-expect-error A button cannot run on a record hidden from Studio.
school.action("journals", "mark", mark);

declare const local: TestSite<typeof school>;
await local.press("attendance", "mark", "ana");
// @ts-expect-error Even the test owner cannot press a button on a hidden record.
await local.press("journals", "mark", "ana");

school.report("register", {
  label: "Register",
  needs: "attendance.read",
  columns: { canMark: field.boolean() },
  rows({ staff }) {
    // @ts-expect-error Hidden journals have no Studio permission.
    staff.can("journals.read");
    return [{ canMark: staff.can("attendance.edit") }];
  },
});

school.tile("journal-count", {
  label: "Journals",
  needs: "any staff",
  // @ts-expect-error A tile cannot link to a hidden collection.
  run: () => ({ value: 1, to: { collection: "journals" } }),
});

defineSite({
  ...definition,
  studio: {
    replace: [
      { screen: { collection: "attendance" }, page: "register" },
      // @ts-expect-error Studio cannot replace a hidden collection.
      { screen: { collection: "journals" }, page: "notes" },
    ],
    menu: [
      { collection: "attendance" },
      // @ts-expect-error Studio cannot open a hidden collection from the menu.
      { collection: "journals" },
    ],
  },
});

defineSite({
  ...definition,
  roles: { tutor: { label: "Tutor", can: ["attendance.read"] } },
  studio: {
    byRole: {
      tutor: { opensOn: { page: "register" }, menu: [{ collection: "attendance" }] },
      editor: { opensOn: { collection: "attendance" } },
      // @ts-expect-error The role was renamed to tutor.
      teacher: { opensOn: { page: "register" } },
    },
  },
});

defineSite({
  ...definition,
  studio: {
    byRole: {
      editor: {
        // @ts-expect-error A hidden collection cannot be a landing page.
        opensOn: { collection: "journals" },
        menu: [
          {
            group: "Teaching",
            items: [
              // @ts-expect-error The collection name is attendance.
              { collection: "attendence" },
            ],
          },
        ],
      },
    },
  },
});

defineSite({
  ...definition,
  studio: {
    byRole: {
      writer: {
        // @ts-expect-error A group is not a page.
        opensOn: { group: "Teaching", items: [{ collection: "attendance" }] },
      },
    },
  },
});

defineSite({
  ...definition,
  studio: {
    // @ts-expect-error Staff settings cannot be replaced.
    replace: [{ screen: "settings", page: "team" }],
  },
});

defineSite({
  ...definition,
  permissions: {
    // @ts-expect-error Only the installed extension can declare this permission.
    "reviews/tickets.approve": "Approve tickets",
  },
});
school.tile("queue", {
  label: "Queue",
  // @ts-expect-error No extension with this permission is installed.
  needs: "reviews/tickets.approve",
  run: () => ({ value: 0 }),
});
