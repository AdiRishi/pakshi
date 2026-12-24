import { z } from "zod";

/** A build with its files. The release service reads no larger one. */
export const maxBuild = 64 * 1024 * 1024;
export const tooLarge = "The build is larger than 64 MiB. Leave out large files.";

const settings = z.record(z.string(), z.string());

/** The first line of a request to the release service. A `deploy` sends the bytes of a build after it. */
export const releaseCommandSchema = z.discriminatedUnion("command", [
  z.strictObject({ command: z.literal("deploy"), simulated: z.boolean(), settings }),
  z.strictObject({
    command: z.literal("rollback"),
    buildId: z.string().optional(),
    settings,
  }),
]);
export type ReleaseCommand = z.infer<typeof releaseCommandSchema>;

/** Each line of the answer. The last one has the result or the error. */
export const releaseLineSchema = z.union([
  z.strictObject({ progress: z.string() }),
  z.strictObject({ result: z.looseObject({ deployment: z.int(), staff: z.url() }) }),
  z.strictObject({ error: z.string() }),
]);
export type ReleaseLine = z.infer<typeof releaseLineSchema>;

/** The last deployment of a project, for someone who isn't connected to it. */
export const deploymentSchema = z.strictObject({
  command: z.enum(["deploy", "rollback"]),
  startedAt: z.int(),
  endedAt: z.int().nullable(),
  /** The last line of progress. */
  step: z.string(),
  error: z.string().nullable(),
});
export type Deployment = z.infer<typeof deploymentSchema>;
