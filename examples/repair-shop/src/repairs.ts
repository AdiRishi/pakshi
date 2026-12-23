import type { StaffInvocation } from "pakshi/server";
import { z } from "zod";

import { formatPence } from "./money.ts";

export const stages = [
  "requested",
  "received",
  "estimated",
  "repairing",
  "ready",
  "collected",
] as const;

const repairValues = z.object({
  contact: z.string(),
  phone: z.string(),
  bike: z.string(),
  problem: z.string(),
  serviceId: z.string(),
  serviceName: z.string(),
  dropOffOn: z.iso.date(),
  stage: z.enum(stages).default("requested"),
  status: z.enum(["open", "cancelled"]).default("open"),
  estimateItem: z.string().optional(),
  estimatePence: z.int().optional(),
  receivedOn: z.iso.date().optional(),
  estimatedOn: z.iso.date().optional(),
  startedOn: z.iso.date().optional(),
  readyOn: z.iso.date().optional(),
  collectedOn: z.iso.date().optional(),
});

export type RepairValues = z.infer<typeof repairValues>;
export type Stage = RepairValues["stage"];

type StoredValues = Extract<StaffInvocation, { operation: "apply" }>["record"]["values"];

export function readRepair(values: StoredValues) {
  return repairValues.parse(values);
}

export const bookingDetails = z.object({
  phone: z.string().trim().min(6).max(30),
  bike: z.string().trim().min(2).max(80),
  problem: z.string().trim().min(5).max(1000),
  dropOffOn: z.iso.date(),
});

/** The short reference that the rider and staff both see. */
export function repairReference(id: string) {
  return id.replaceAll("-", "").slice(-6).toUpperCase();
}

export interface EstimateOption {
  item: string;
  pence: number;
}

interface PricedService {
  price: number;
  estimates?: readonly { data: { item: string; price: number } }[];
}

/** The estimates staff can issue for a service, from its published prices. */
export function estimateMenu({ price, estimates = [] }: PricedService): EstimateOption[] {
  return [
    { item: "Standard work", price },
    ...estimates.map(({ data }) => ({ item: data.item, price: data.price })),
  ]
    .filter((option) => option.price >= 0)
    .map((option) => ({ item: option.item, pence: Math.round(option.price * 100) }));
}

export interface Step {
  value: string;
  label: string;
  changes: Partial<RepairValues>;
}

/** Every change that staff can make to a repair in its current stage. */
export function nextSteps(
  repair: RepairValues,
  menu: readonly EstimateOption[],
  today: string,
): Step[] {
  if (repair.status === "cancelled") {
    return [
      {
        value: `undo:${repair.stage}`,
        label: `Undo: reopen this repair (${stageNames[repair.stage]})`,
        changes: { status: "open" },
      },
    ];
  }
  const cancel: Step = {
    value: "cancel",
    label: "Cancel this repair",
    changes: { status: "cancelled" },
  };
  const undo = (stage: Stage, label: string): Step => ({
    value: `undo:${stage}`,
    label: `Undo: ${label}`,
    changes: { stage },
  });
  const estimates = (verb: string) =>
    menu
      .filter(
        ({ item, pence }) =>
          repair.stage === "received" ||
          item !== repair.estimateItem ||
          pence !== repair.estimatePence,
      )
      .map(({ item, pence }) => ({
        value: `estimate:${pence}:${item}`,
        label: `${verb} ${formatPence(pence)} for ${item}`,
        changes: {
          stage: "estimated",
          estimateItem: item,
          estimatePence: pence,
          estimatedOn: today,
        },
      })) satisfies Step[];

  switch (repair.stage) {
    case "requested":
      return [
        {
          value: "receive",
          label: "Check in the bike",
          changes: { stage: "received", receivedOn: today },
        },
        cancel,
      ];
    case "received":
      return [...estimates("Issue estimate:"), undo("requested", "bike has not arrived"), cancel];
    case "estimated":
      return [
        {
          value: "start",
          label: "Rider agreed, start the repair",
          changes: { stage: "repairing", startedOn: today },
        },
        ...estimates("Change estimate:"),
        undo("received", "withdraw the estimate"),
        cancel,
      ];
    case "repairing":
      return [
        {
          value: "finish",
          label: "Mark ready to collect",
          changes: { stage: "ready", readyOn: today },
        },
        ...estimates("Stop and ask about a new estimate:"),
        undo("estimated", "repair has not started"),
        cancel,
      ];
    case "ready":
      return [
        {
          value: "collect",
          label: "Mark collected",
          changes: { stage: "collected", collectedOn: today },
        },
        undo("repairing", "back to repairing"),
      ];
    case "collected":
      return [undo("ready", "not collected yet")];
  }
}

export const stageNames: Record<Stage, string> = {
  requested: "Booked in",
  received: "Checked in",
  estimated: "Estimate issued",
  repairing: "Being repaired",
  ready: "Ready to collect",
  collected: "Collected",
};
