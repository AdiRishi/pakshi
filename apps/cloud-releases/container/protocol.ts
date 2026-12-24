import { maxBuild, releaseCommandSchema, tooLarge } from "@repo/cloud-contract";
import { z } from "zod";

const maxHeader = 1024 * 1024;

const headerSchema = z
  .string()
  .transform((text, context) => {
    try {
      return JSON.parse(text);
    } catch {
      context.addIssue("Invalid JSON");
      return z.NEVER;
    }
  })
  .pipe(releaseCommandSchema);

export class InvalidRequest extends Error {}

/** Splits a request into its command and the build, and stops reading one that is too large. */
export async function readRequest(body: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of body) {
    length += chunk.byteLength;
    if (length > maxHeader + maxBuild) throw new InvalidRequest(tooLarge);
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const end = bytes.indexOf("\n");
  if (end === -1 || end > maxHeader) throw new InvalidRequest("The request has no command.");
  const command = headerSchema.safeParse(bytes.toString("utf8", 0, end));
  if (!command.success) throw new InvalidRequest("Update @pakshi/cli. This request is not valid.");
  return { command: command.data, build: bytes.subarray(end + 1) };
}
