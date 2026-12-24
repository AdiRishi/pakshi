import { collection, date, money, reference, select, text } from "pakshi";

export const stages = [
  "requested",
  "received",
  "estimated",
  "repairing",
  "ready",
  "collected",
] as const;

/** Staff move a repair along with the actions in pakshi.config.ts, not by editing these. */
const readOnly = true;

export const repairs = collection({
  label: "Repairs",
  fields: {
    bike: text({ label: "Bike", required: true }),
    problem: text({ label: "Problem", multiline: true, required: true }),
    service: reference("services", { label: "Service", required: true }),
    serviceName: text({ label: "Service when booked", required: true }),
    dropOffOn: date({ label: "Drop-off", required: true }),
    contact: text({ label: "Email", required: true }),
    phone: text({ label: "Phone", required: true }),
    stage: select(stages, { label: "Stage", required: true, readOnly }),
    status: select(["open", "cancelled"], { label: "Status", required: true, readOnly }),
    estimateItem: text({ label: "Estimate covers", readOnly }),
    estimatePence: money({ label: "Estimate", currency: "GBP", readOnly }),
    receivedOn: date({ label: "Checked in", readOnly }),
    estimatedOn: date({ label: "Estimate issued", readOnly }),
    startedOn: date({ label: "Work started", readOnly }),
    readyOn: date({ label: "Ready", readOnly }),
    collectedOn: date({ label: "Collected", readOnly }),
    rider: text({ label: "Account", required: true, readOnly }),
    /** The booking form's own key, so sending it twice books one repair. */
    request: text({ label: "Booking request", required: true, unique: true, readOnly }),
  },
  indexes: [["rider", "dropOffOn"], ["stage"]],
});
