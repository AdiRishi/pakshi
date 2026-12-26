// Cloudflare gives no code for these, so its words have to do.

/** A script that doesn't exist, not yet everywhere, or no longer. */
export const isMissing = ({ message }: Error) =>
  message.startsWith("Worker not found") || message.includes("has been deleted");

/** Cloudflare forgets a run of a workflow some days after it has ended. */
export const isForgottenRun = (error: unknown) => String(error).includes("not_found");
