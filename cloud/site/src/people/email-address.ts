import { Refused } from "@repo/cloud-contract";
import { z } from "zod";

/** An address that somebody typed, in the form in which accounts have it. */
export function readEmail(typed: string) {
  const { data: email } = z.email().safeParse(typed.trim().toLowerCase());
  if (email === undefined) throw new Refused({ reason: "This isn't an email address." });
  return email;
}
