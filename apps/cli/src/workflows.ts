/** Nobody should find out later. */
export const waitingWorkflows = (names: readonly string[]) =>
  names.length
    ? [
        `Runs of ${names.join(", ")} that were still waiting aren't in the backup, because Cloudflare keeps them and gives out no copy.`,
      ]
    : [];
