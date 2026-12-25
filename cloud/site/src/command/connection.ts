import { isComputerName } from "@repo/cloud-contract/computer-name";
import { z } from "zod";

/** What the page for `pakshi login` gets in its address. Anybody can write such an address. */
export const connection = z.object({
  /** The hash of a secret that only the command has. */
  request: z.string().regex(/^[0-9a-f]{64}$/u),
  /** The router turns a name like "7" into a number. */
  computer: z.coerce.string().refine(isComputerName),
});
