import { createStaffClient } from "pakshi/staff";

const staff = createStaffClient();

export async function openRequest(id: string) {
  const { record } = await staff.call("records.open", { collection: "requests", id });
  return { record, canApprove: record.actions.includes("approve") };
}

export function approve({ id, version }: Awaited<ReturnType<typeof openRequest>>["record"]) {
  return staff.call("records.run_action", {
    collection: "requests",
    id,
    version,
    action: "approve",
    language: "en-AU",
    input: {},
  });
}
