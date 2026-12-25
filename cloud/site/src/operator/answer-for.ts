import { NotNow, Refused } from "@repo/cloud-contract";

/** What a button in Studio says, also if it wasn't possible. */
export async function answerFor(work: () => Promise<string>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof NotNow || error instanceof Refused) return error.reason;
    throw error;
  }
}
