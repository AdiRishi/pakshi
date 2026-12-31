import { createStaffClient } from "pakshi/staff";
import type { StudioProps } from "pakshi/studio";

import type { site } from "./site.ts";

declare module "pakshi" {
  interface Register {
    site: typeof site;
  }
}

const staff = createStaffClient();

export async function newRequest() {
  const { collections } = await staff.call("studio.open", {});
  const requests = collections.find(({ name }) => name === "requests");
  if (!requests?.can.create || !requests.staffScope) return;
  const choices = await staff.call("records.choices", {
    collection: requests.name,
    to: "branches",
    language: "en-AU",
    search: null,
    forCreate: true,
  });
  return choices.length === 1 ? { [requests.staffScope]: choices[0]?.id } : undefined;
}

export function useQueue({ useList }: StudioProps) {
  const queue = useList("requests");
  return queue.data?.items.map((record) => ({
    canApprove: record.actions.includes("approve"),
    canEdit: record.can?.change,
    version: record.version,
  }));
}

export async function openRequest(id: string) {
  const { record } = await staff.call("records.open", { collection: "requests", id });
  return { record, canEdit: record.can?.change, canApprove: record.actions.includes("approve") };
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
