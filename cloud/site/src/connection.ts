import { z } from "zod";

/** What the page for `pakshi login` gets in its address. Anybody can write such an address. */
export const connection = z.object({
  /** The hash of a secret that only the command has. */
  request: z.string().regex(/^[0-9a-f]{64}$/u),
  computer: z
    .string()
    .regex(/^[\p{L}\p{N}._ -]+$/u)
    .max(80),
});

/** Both are empty if something is missing or wrong. */
export const readConnection = (search: Readonly<Record<string, unknown>>) =>
  // The router turns a name like "7" into a number.
  connection.safeParse({ ...search, computer: String(search.computer) }).data ?? {
    request: "",
    computer: "",
  };
