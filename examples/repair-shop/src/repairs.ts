import type { RecordOf } from "pakshi";
import { z } from "zod";

import { type repairs, stages } from "./collections/repairs.ts";
import { formatPence } from "./money.ts";

export { stages } from "./collections/repairs.ts";

export type Repair = RecordOf<typeof repairs.fields>;
export type Stage = Repair["stage"];
/** What the rules below read. */
export type RepairState = Pick<Repair, "stage" | "status">;
type Changes = Partial<Omit<Repair, "id" | "version" | "createdAt" | "updatedAt">>;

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

export const stageNames: Record<Stage, string> = {
  requested: "Booked in",
  received: "Checked in",
  estimated: "Estimate issued",
  repairing: "Being repaired",
  ready: "Ready to collect",
  collected: "Collected",
};

/** Work starts only once the rider has agreed an estimate, so none of these skip that stage. */
const next: Partial<Record<Stage, Stage>> = {
  requested: "received",
  estimated: "repairing",
  repairing: "ready",
  ready: "collected",
};
const dated: Partial<Record<Stage, keyof Changes>> = {
  received: "receivedOn",
  repairing: "startedOn",
  ready: "readyOn",
  collected: "collectedOn",
};

export type Outcome = { changes: Changes } | { refused: string };

/** Moves a repair one stage on, or back one stage after a mistake. */
export function moveRepair({ stage, status }: RepairState, to: Stage, today: string): Outcome {
  if (status === "cancelled") return { refused: "Reopen this repair before you move it." };
  if (next[stage] === to) {
    const day = dated[to];
    return { changes: { stage: to, ...(day && { [day]: today }) } };
  }
  if (stages.indexOf(to) === stages.indexOf(stage) - 1) return { changes: { stage: to } };
  if (to === "repairing" && stage !== "ready")
    return { refused: "Issue an estimate and get the rider's agreement first." };
  return { refused: `This repair is at "${stageNames[stage]}". Move it one stage at a time.` };
}

export function issueEstimate(
  { stage, status }: RepairState,
  item: string,
  menu: readonly EstimateOption[],
  today: string,
): Outcome {
  if (status === "cancelled" || !["received", "estimated", "repairing"].includes(stage))
    return { refused: "Check in the bike before you issue an estimate." };
  const wanted = item.trim().toLowerCase();
  const option = menu.find((entry) => entry.item.toLowerCase() === wanted);
  if (!option) {
    const choices = menu.map((entry) => `${entry.item} (${formatPence(entry.pence)})`);
    return {
      refused: choices.length
        ? `The price list has no "${item}". Choose ${choices.join(", ")}.`
        : "Publish this service again in Content to issue an estimate.",
    };
  }
  return {
    changes: {
      stage: "estimated",
      estimateItem: option.item,
      estimatePence: option.pence,
      estimatedOn: today,
    },
  };
}

export function setCancelled({ stage, status }: RepairState, cancelled: boolean): Outcome {
  if (cancelled && ["ready", "collected"].includes(stage))
    return { refused: "The work is done. Ask the rider to collect the bike." };
  const wanted = cancelled ? "cancelled" : "open";
  if (status === wanted) return { refused: `This repair is already ${wanted}.` };
  return { changes: { status: wanted } };
}
