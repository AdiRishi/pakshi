import { site } from "./site";

const patient = await site.accounts.save({ contactByPhone: true });
export const approved: boolean = patient.approved;
// @ts-expect-error Only staff with the permission or business code can approve a patient.
await site.accounts.save({ approved: true });
await site.system.accounts.update(patient.id, { approved: true });
