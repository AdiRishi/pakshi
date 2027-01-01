import { defineSite, field, records } from "pakshi";

export const site = defineSite({
  name: "Workshops",
  timeZone: "Australia/Sydney",
  languages: ["en-AU"],
  data: {
    branches: records({ fields: { name: field.text() } }),
    requests: records({
      fields: {
        subject: field.text(),
        branchId: field.reference({ to: "branches" }),
        approved: field.boolean({ default: false, staff: "read" }),
      },
      staffScope: "branchId",
    }),
  },
  permissions: { "requests.approve": "Approve requests" },
  roles: {
    reader: { label: "Reader", can: ["requests.read"] },
    manager: { label: "Manager", can: ["requests.read", "requests.approve"] },
  },
});

export const approve = site.action("requests", "approve", {
  label: "Approve",
  needs: "requests.approve",
  when: { approved: false },
  async run({ record }) {
    await site.system.data.requests.update(
      record.id,
      { approved: true },
      { if: { version: record.version, approved: false } },
    );
  },
});
