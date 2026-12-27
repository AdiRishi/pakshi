import { isComputerName } from "@repo/cloud-contract/computer-name";
import { refuseProjectName } from "@repo/cloud-contract/project-name";
import { z } from "zod";

/** The router turns a name like "7" into a number. */
const name = z.union([z.string(), z.number(), z.boolean()]).pipe(z.coerce.string());
const computer = name.refine(isComputerName);

export const accountConnection = z.object({
  request: z.string().regex(/^[0-9a-f]{64}$/u),
  computer,
  project: z.never().optional(),
});

export const projectConnection = z.object({
  request: z.string().regex(/^project-[0-9a-f]{64}$/u),
  computer,
  project: name.refine((name) => refuseProjectName(name) === null),
});

/** What the page for `pakshi login` gets in its address. Anybody can write such an address. */
export const connection = z.union([accountConnection, projectConnection]);
