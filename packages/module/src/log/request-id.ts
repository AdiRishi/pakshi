import { requestHeaderName } from "@repo/definition/hosting";

import { isPlain } from "./line.ts";

/**
 * The ID of a request. Cloudflare gives it one, which its own logs have too, and the site and the
 * Runtime pass on that of a visitor.
 */
export const requestIdOf = ({ headers }: Request) => {
  const given = headers.get("Cf-Ray")?.split("-")[0] ?? headers.get(requestHeaderName);
  return given && isPlain(given) ? given : crypto.randomUUID();
};

/** What somebody reads if something broke before anything could answer them. */
export function answerBroken({ headers }: Request, request: string) {
  const failed = `Something went wrong in Pakshi. It has the ID ${request}.`;
  return headers.get("Accept")?.includes("text/html")
    ? new Response(failed, { status: 500 })
    : Response.json({ failed, request }, { status: 500 });
}
