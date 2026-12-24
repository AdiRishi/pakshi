import { z } from "zod";

/** Each line of an answer from the release service. The last one has the result or the error. */
export const lineSchema = z.union([
  z.strictObject({ progress: z.string() }),
  z.strictObject({ error: z.string() }),
  z.strictObject({ result: z.json() }),
]);

export const inspectionSchema = z.looseObject({ buildId: z.string(), staff: z.url() });

export const domainChangeSchema = z.strictObject({
  action: z.enum(["attach", "main", "detach"]),
  hostname: z.string(),
});
export type DomainChange = z.infer<typeof domainChangeSchema>;

/** Where visitors find a site, and what is still missing for a new domain. */
export const addressesSchema = z.strictObject({
  main: z.url(),
  others: z.array(z.url()),
  pending: z.string().optional(),
  records: z
    .array(z.strictObject({ type: z.enum(["CNAME", "TXT"]), name: z.string(), value: z.string() }))
    .optional(),
});

/** What the deletion of a project ends with. */
export const deletionSchema = z.strictObject({ project: z.string() });

export const storedFilesSchema = z.array(
  z.strictObject({ key: z.string(), size: z.int().nonnegative() }),
);
/** Who can open a project's Studio. A backup keeps this list, so that they can be invited again. */
export const studioStaffSchema = z.array(
  z.strictObject({
    name: z.string(),
    email: z.string(),
    owner: z.boolean(),
    permissions: z.array(z.string()),
  }),
);
/** The answer with the database has its bookmark in this header. */
export const bookmarkHeader = "X-Pakshi-Bookmark";
/** The answers with the live build and with the database have the number of the live deployment in this header. */
export const deploymentHeader = "X-Pakshi-Deployment";
