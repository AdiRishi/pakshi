import { type Place, placeOf } from "@repo/definition/hosting";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

/** Where Cloudflare thinks that a request comes from. */
const From = z.object({ timezone: z.string() });

/** Where whoever makes a project is, because most of its visitors are often there too. */
export function guessPlace(): Place | null {
  const request = getRequest();
  const { data: from } = From.safeParse("cf" in request ? request.cf : null);
  return from ? placeOf(from.timezone) : null;
}
