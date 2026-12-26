import type { BuildsBucket, Engine, openEngine } from "@repo/cloud-projects";

/**
 * Keeps one file of a build that was offered. R2 only takes it if it has the hash and the size that
 * the build says.
 */
export const uploadsTo =
  (
    findUpload: ReturnType<typeof openEngine>["findUpload"],
    builds: BuildsBucket,
  ): Engine["uploadFile"] =>
  async (project, build, file) => {
    const found = await findUpload(project, build, file.hash);
    if (found.status !== "done") return found;
    try {
      const body = file.body.pipeThrough(new FixedLengthStream(found.size));
      await builds.put(found.key, body, { sha256: file.hash });
      return { status: "done" };
    } catch (error) {
      console.error("A file wasn't stored", error);
      return { status: "later", reason: "A file didn't arrive whole." };
    }
  };
