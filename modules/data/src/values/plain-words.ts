import type { Refusal } from "@repo/runtime";

/** What a refusal says to staff. Its own message is for whoever wrote the site's code. */
export const plainMessage = ({ message, problems }: Refusal) =>
  problems?.length
    ? problems
        .map((one) =>
          one.language === undefined ? one.message : `In ${one.language}: ${one.message}`,
        )
        .join("\n")
    : message;
