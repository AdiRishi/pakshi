import { type Engine, type Outcome, type Project } from "@repo/cloud-projects";

/**
 * Keeps one file of a build that was offered. R2 only takes it if it has the hash and the size that
 * the build says.
 */
export async function uploadFile(
  engine: Engine,
  builds: R2Bucket,
  project: Project,
  build: string,
  file: { readonly hash: string; readonly body: ReadableStream<Uint8Array> },
): Promise<Outcome> {
  const found = await engine.findUpload(project, build, file.hash);
  if (found.status !== "done") return found;
  try {
    const body = file.body.pipeThrough(new FixedLengthStream(found.size));
    await builds.put(found.key, body, { sha256: file.hash });
    return { status: "done" };
  } catch (error) {
    console.error("A file wasn't stored", error);
    return { status: "later", reason: "A file didn't arrive whole." };
  }
}
