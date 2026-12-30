import { content, defineSite, field, form, records } from "pakshi";

const branchId = field.reference({ to: "branches" });
const fields = {
  branchId,
  subject: field.text(),
  customerId: field.reference({ to: "customers" }),
  regionId: field.reference({ to: "regions", optional: true }),
  agentIds: field.reference({ to: "agents", many: true }),
  office: field.group({ fields: { branchId } }),
};
records({ fields, staffScope: "branchId" });
records({ fields, staffScope: "customerId" });
// @ts-expect-error There is no centreId in fields.
records({ fields, staffScope: "centreId" });
// @ts-expect-error Only references identify a directory.
records({ fields, staffScope: "subject" });
// @ts-expect-error An optional reference can leave a record unassigned.
records({ fields, staffScope: "regionId" });
// @ts-expect-error A record belongs to just one directory entry.
records({ fields, staffScope: "agentIds" });
// @ts-expect-error The reference must be a top-level field.
records({ fields, staffScope: "office.branchId" });
// @ts-expect-error Moderated records have separate published versions.
records({ fields, moderated: true, staffScope: "branchId" });
// @ts-expect-error A visitor can change a field of their own record.
records({ fields, owned: true, whenAccountDeleted: "keep", staffScope: "branchId" });
// @ts-expect-error Forms are submitted by visitors.
form({ fields: { branchId }, staffScope: "branchId" });
// @ts-expect-error Editorial entries have drafts.
content({ fields: { branchId }, staffScope: "branchId" });

const basics = { name: "Workshops", languages: ["en"], timeZone: "Australia/Sydney" } as const;
const requests = records({ fields: { branchId }, staffScope: "branchId" });
defineSite({
  ...basics,
  data: {
    branches: content({ fields: { name: field.text() } }),
    // @ts-expect-error The directory must hold records.
    requests,
  },
});
defineSite({
  ...basics,
  data: {
    // @ts-expect-error A collection cannot be its own directory.
    branches: requests,
  },
});
