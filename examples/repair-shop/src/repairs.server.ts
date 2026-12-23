import type { Client } from "pakshi";
import type { StaffDecision, StaffInvocation } from "pakshi/server";

import type config from "../pakshi.config";
import { dayKey, formatDay } from "./days";
import { formatPence } from "./money";
import {
  type EstimateOption,
  type RepairValues,
  estimateMenu,
  nextSteps,
  readRepair,
  repairReference,
  stageNames,
} from "./repairs";

type Services = Client<typeof config>["content"]["services"];

async function menuFor(serviceId: string, services: Services) {
  const service = await services.get(serviceId);
  return service && estimateMenu(service.data);
}

export async function manageRepairs(
  input: StaffInvocation,
  services: Services,
): Promise<StaffDecision> {
  if (input.collection !== "repairs") return { status: "forbidden" };
  const today = dayKey(new Date());

  if (input.operation === "apply") {
    const repair = readRepair(input.record.values);
    const menu = (await menuFor(repair.serviceId, services)) ?? [];
    // A price that staff changed since the list loaded no longer matches a step.
    const step = nextSteps(repair, menu, today).find(({ value }) => value === input.value);
    return step ? { status: "update", changes: step.changes } : { status: "conflict" };
  }

  const repairs = input.records.map(({ id, values }) => ({ id, repair: readRepair(values) }));
  const menus = new Map(
    await Promise.all(
      [...new Set(repairs.map(({ repair }) => repair.serviceId))].map(
        async (id) => [id, await menuFor(id, services)] as const,
      ),
    ),
  );
  return {
    status: "allowed",
    cards: repairs.map(({ id, repair }) => {
      const menu = menus.get(repair.serviceId) ?? null;
      return {
        id,
        title: `${repairReference(id)}: ${repair.bike}`,
        description: describe(repair, menu),
        choices: nextSteps(repair, menu ?? [], today).map(({ value, label }) => ({ value, label })),
      };
    }),
  };
}

function describe(repair: RepairValues, menu: EstimateOption[] | null) {
  const { stage, estimateItem, estimatePence } = repair;
  const status = repair.status === "cancelled" ? "Cancelled" : stageNames[stage];
  const lines = [
    `${status}. ${repair.serviceName}, drop-off ${formatDay(repair.dropOffOn, { dateStyle: "medium" })}.`,
    `Problem: ${repair.problem}`,
    `Rider: ${repair.phone}, ${repair.contact}`,
  ];
  if (estimatePence !== undefined && !["requested", "received"].includes(stage)) {
    lines.push(`Estimate: ${formatPence(estimatePence)} for ${estimateItem}`);
  }
  if (!menu && ["requested", "received"].includes(stage)) {
    lines.push("Publish this service again in Content to issue an estimate.");
  }
  return lines.join("\n");
}
