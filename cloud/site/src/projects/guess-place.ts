import type { Place } from "@repo/definition/hosting";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

/** Where Cloudflare thinks that a request comes from. */
const From = z.object({ continent: z.string(), longitude: z.coerce.number() });

/** Where whoever makes a project is, because most of its visitors are often there too. */
export function guessPlace(): Place | null {
  const request = getRequest();
  const { data: from } = From.safeParse("cf" in request ? request.cf : null);
  switch (from?.continent) {
    case "AF":
      return "africa";
    case "AS":
      return from.longitude < 60 ? "middle-east" : "asia";
    case "EU":
      return from.longitude < 20 ? "western-europe" : "eastern-europe";
    case "NA":
      return from.longitude < -100 ? "north-america-west" : "north-america-east";
    case "OC":
      return "oceania";
    case "SA":
      return "south-america";
    default:
      return null;
  }
}
